// Runtime del guardián. Este archivo se INCRUSTA tal cual en los scripts que
// genera arnes (.agents/hooks/arnes-guardian.mjs y el plugin de OpenCode), así
// que debe ser JavaScript puro, sin imports ni dependencias.
//
// Las líneas "export function" se convierten en "function" al incrustarlo.

/** Claves cuyo valor es un comando de shell o una consulta a base de datos. */
const COMMAND_KEYS = ["command", "cmd", "script", "commandLine", "query", "sql", "statement", "statements"];

/**
 * Extrae los textos a revisar del JSON que manda cada agente. Ignora a
 * propósito el contenido de archivos (content, new_string…): escribir una
 * migración con DROP TABLE no es lo mismo que ejecutarla.
 */
export function collectTexts(input) {
  const out = [];
  const visit = (v, key, depth) => {
    if (depth > 8 || v == null) return;
    if (typeof v === "string") {
      if (key && COMMAND_KEYS.includes(key)) out.push(v);
      else if (key === "toolArgs" || key === "tool_args" || key === "arguments") {
        try {
          visit(JSON.parse(v), undefined, depth + 1);
        } catch {
          /* no es JSON */
        }
      }
      return;
    }
    if (Array.isArray(v)) {
      if (key && COMMAND_KEYS.includes(key) && v.every((x) => typeof x === "string")) {
        out.push(v.join(" "));
        return;
      }
      for (const x of v) visit(x, key, depth + 1);
      return;
    }
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) visit(x, k, depth + 1);
  };
  visit(input, undefined, 0);
  return out;
}

/** Programas que EJECUTAN lo que reciben por un heredoc (su contenido sí se revisa). */
const EXECUTES_STDIN =
  /\b(bash|sh|zsh|dash|ksh|fish|pwsh|powershell|cmd|psql|mysql|mariadb|sqlite3|sqlcmd|mongosh|mongo|redis-cli|ssh|eval|xargs|docker\s+exec|kubectl\s+exec)\b/;

/**
 * Quita texto que es DATO y no se ejecuta, para evitar falsos positivos:
 *  - cuerpos de heredoc enviados a programas que no los ejecutan (cat > archivo, python -, git commit -F -)
 *  - el mensaje de `git commit -m "..."`
 * Si el heredoc va a bash/psql/ssh…, su contenido se mantiene y se revisa.
 */
export function stripInertContent(text) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    const m = /<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1/.exec(line);
    if (!m) continue;
    const delim = m[2];
    const segment = (line.slice(0, m.index).split(/&&|\|\||;|\|/).pop() || "") + " " + line.slice(m.index + m[0].length);
    const executes = EXECUTES_STDIN.test(segment);
    let j = i + 1;
    const body = [];
    while (j < lines.length && lines[j].trim() !== delim) body.push(lines[j++]);
    if (executes) out.push(...body);
    if (j < lines.length) out.push(lines[j]);
    i = j;
  }
  return out
    .join("\n")
    .replace(/(\bgit\s+commit\b[^;&|\n]*?\s-[a-zA-Z]*m\s*)("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1""');
}

/** Devuelve la primera regla que bloquea alguno de los textos, o null. */
export function findViolation(texts, rules, allow) {
  for (const raw of texts) {
    const text = stripInertContent(raw).replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (allow.some((a) => new RegExp(a, "i").test(text))) continue;
    for (const rule of rules) {
      if (new RegExp(rule.pattern, "i").test(text)) return { rule, text };
    }
  }
  return null;
}

export function blockMessage(hit) {
  const cmd = hit.text.length > 300 ? hit.text.slice(0, 300) + "…" : hit.text;
  return (
    `BLOQUEADO por el guardián de arnes (${hit.rule.id}): ${hit.rule.reason}.\n` +
    `Comando: ${cmd}\n` +
    `Es una operación destructiva o irreversible. No intentes rodearla (scripts, alias, otra herramienta ` +
    `o variantes del comando): explica al usuario qué querías hacer y por qué, y deja que la ejecute él ` +
    `manualmente si está seguro.`
  );
}

/** Respuesta de bloqueo en el formato de cada agente. */
export function blockResponse(agent, hit) {
  const msg = blockMessage(hit);
  switch (agent) {
    case "cursor":
      return { code: 2, stdout: JSON.stringify({ permission: "deny", user_message: msg, agent_message: msg }), stderr: msg };
    case "copilot":
      return { code: 0, stdout: JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: msg }), stderr: "" };
    case "antigravity":
      return { code: 0, stdout: JSON.stringify({ decision: "deny", reason: msg }), stderr: "" };
    default:
      // Claude Code y Codex: exit 2 bloquea y stderr llega al modelo.
      return { code: 2, stdout: "", stderr: msg };
  }
}
