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
  if (hit.rule.category === "nube") {
    return (
      `EN PAUSA por el guardián de arnes (${hit.rule.id}): ${hit.rule.reason}.\n` +
      `Comando: ${cmd}\n` +
      `Crear o cambiar recursos en la nube cuesta dinero o afecta servicios en uso. No lo rodees: explica al ` +
      `usuario qué recurso, por qué hace falta, el costo estimado y cómo se deshace. Si lo aprueba, que lo ` +
      `ejecute él (en Claude Code: "! comando") o lo añada a guardian.allow.`
    );
  }
  return (
    `BLOQUEADO por el guardián de arnes (${hit.rule.id}): ${hit.rule.reason}.\n` +
    `Comando: ${cmd}\n` +
    `Es una operación destructiva o irreversible. No intentes rodearla (scripts, alias, otra herramienta ` +
    `o variantes del comando): explica al usuario qué querías hacer y por qué, y deja que la ejecute él ` +
    `manualmente si está seguro.`
  );
}

// ---------- Jardín: malas hierbas que no se pueden escribir ----------

const PATH_KEYS = ["file_path", "filePath", "path", "file", "notebook_path", "target_file"];
const TEXT_KEYS = ["content", "new_string", "newString", "new_str", "file_text", "new_source", "code_edit", "contents"];

/**
 * Lo que la IA intenta ESCRIBIR, con su archivo: [{ path, text }]. Solo el texto nuevo
 * (new_string, content…), no el que se reemplaza. Entiende también los parches de Codex
 * (`*** Add File: x` / `*** Update File: x` con líneas `+`).
 */
export function collectWrites(input) {
  const out = [];
  const visit = (v, path, depth) => {
    if (depth > 8 || v == null) return;
    if (typeof v === "string") {
      if (v.includes("*** Begin Patch")) out.push(...patchWrites(v));
      else if (v.startsWith("{") && depth < 8) {
        try {
          visit(JSON.parse(v), path, depth + 1); // toolArgs de Copilot llega como JSON en texto
        } catch {
          /* no es JSON */
        }
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) visit(x, path, depth + 1);
      return;
    }
    if (typeof v === "object") {
      const own = PATH_KEYS.map((k) => v[k]).find((x) => typeof x === "string");
      const here = own || path;
      for (const k of TEXT_KEYS) if (typeof v[k] === "string" && here) out.push({ path: here, text: v[k] });
      for (const [k, x] of Object.entries(v)) if (!TEXT_KEYS.includes(k)) visit(x, here, depth + 1);
    }
  };
  visit(input, undefined, 0);
  return out;
}

function patchWrites(patch) {
  const out = [];
  let cur = null;
  for (const line of patch.split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add|Update) File: (.+)$/.exec(line);
    if (m) {
      cur = { path: m[1].trim(), text: "" };
      out.push(cur);
    } else if (/^\*\*\* /.test(line)) cur = null;
    else if (cur && line.startsWith("+")) cur.text += line.slice(1) + "\n";
  }
  return out;
}

/** Glob simple (`**`, `*`, `?`) a RegExp sobre rutas con `/`. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("(^|/)" + re + "$");
}

export function weedApplies(weed, path) {
  const p = String(path).replace(/\\/g, "/");
  if (weed.exclude && weed.exclude.some((g) => globToRegExp(g).test(p))) return false;
  if (!weed.globs || !weed.globs.length) return true;
  return weed.globs.some((g) => globToRegExp(g).test(p));
}

/** Ruta dentro del repo: las IAs mandan rutas absolutas y los globs (`test/**`) son relativos. */
export function relativePath(path, cwd) {
  const p = String(path).replace(/\\/g, "/");
  if (!cwd) return p;
  const base = String(cwd).replace(/\\/g, "/").replace(/\/+$/, "");
  return p.toLowerCase().startsWith(base.toLowerCase() + "/") ? p.slice(base.length + 1) : p;
}

/**
 * Primera mala hierba que aparece en lo que se va a escribir, o null.
 * opts.cwd: raíz del repo, para evaluar los globs sobre la ruta relativa.
 * opts.prior(path): contenido actual del archivo; lo que ya estaba no bloquea (solo lo nuevo).
 */
export function findWeed(writes, weeds, opts = {}) {
  for (const w of writes) {
    const rel = relativePath(w.path, opts.cwd);
    let before;
    for (const weed of weeds) {
      if (!weedApplies(weed, rel)) continue;
      const re = new RegExp(weed.pattern, (weed.flags || "").replace(/g/g, "") + "g");
      for (const m of w.text.matchAll(re)) {
        if (opts.prior) {
          if (before === undefined) before = opts.prior(w.path) || "";
          if (m[0] && before.includes(m[0])) continue; // ya estaba en el archivo: no lo trajo esta escritura
        }
        const line = w.text.slice(0, m.index).split("\n").length;
        const snippet = w.text.split("\n")[line - 1].trim().slice(0, 200);
        return { weed, path: w.path, snippet };
      }
    }
  }
  return null;
}

export function weedMessage(hit) {
  return (
    `BLOQUEADO por el jardín de arnes (${hit.weed.id}): ${hit.weed.title}.\n` +
    `Archivo: ${hit.path}\nTexto: ${hit.snippet}\n` +
    `Forma correcta: ${hit.weed.fix}\n` +
    `Es una mala práctica prohibida en este proyecto. Reescribe el cambio de la forma correcta; ` +
    `no la disfraces para esquivar el patrón.`
  );
}

/** Respuesta de bloqueo en el formato de cada agente. `msg` sustituye al mensaje del guardián. */
export function blockResponse(agent, hit, message) {
  const msg = message || blockMessage(hit);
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

// ---------- Actividad: qué hace cada sesión (lo lee la planta de la interfaz) ----------

const cut = (s, n) => (s == null ? undefined : String(s).slice(0, n));

/**
 * Resumen de una acción para la planta: quién (agente y sesión), dónde, qué herramienta y, si
 * el guardián o el jardín la pararon, por qué. Solo datos cortos: nunca el contenido de archivos.
 */
export function activityEvent(agent, input, hit, weedHit, now) {
  input = input && typeof input === "object" ? input : {};
  let args = input.tool_input || input.toolInput || input.arguments || input.args || {};
  if (typeof input.toolArgs === "string") {
    try { args = JSON.parse(input.toolArgs); } catch { args = { command: input.toolArgs }; }
  }
  if (!args || typeof args !== "object") args = {};
  const pick = (k) => args[k] ?? input[k];
  let tool = input.tool_name || input.toolName || input.tool || "";
  const ev = input.hook_event_name || "";
  if (!tool) {
    if (/ReadFile/i.test(ev)) tool = "Read";
    else if (/FileEdit/i.test(ev)) tool = "Edit";
    else if (/MCP/i.test(ev)) tool = "mcp";
    else if (pick("command")) tool = "Bash";
  }
  if (/^(bash|shell|run_in_terminal|powershell)$/i.test(tool)) tool = "Bash";
  if (/^(edit|write|create|str_replace\w*|apply_patch)$/i.test(tool)) tool = "Edit";
  if (/^(view|read|read_file)$/i.test(tool)) tool = "Read";
  const out = {
    t: now,
    agent,
    session: String(input.session_id || input.conversation_id || input.sessionId || ""),
    cwd: input.cwd || (Array.isArray(input.workspace_roots) && input.workspace_roots[0]) || "",
    tool,
    input: {
      file_path: cut(pick("file_path") || pick("filePath") || pick("path") || pick("notebook_path"), 300),
      command: cut(pick("command"), 300),
      pattern: cut(pick("pattern"), 120),
      url: cut(pick("url") || pick("query"), 200),
      description: cut(pick("description"), 120),
      subagent_type: cut(pick("subagent_type"), 60),
    },
  };
  if (input.transcript_path) out.transcript = input.transcript_path;
  if (hit) out.pause = { rule: hit.rule.id, command: cut(hit.text, 300), text: blockMessage(hit) };
  else if (weedHit) out.pause = { rule: weedHit.weed.id, command: cut(weedHit.path, 300), text: weedMessage(weedHit) };
  return out;
}
