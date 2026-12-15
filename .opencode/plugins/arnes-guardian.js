// Generado por arnes — guardián de operaciones destructivas. No editar:
// configúralo en .arnes/arnes.yaml (guardian.*) y las malas hierbas en .arnes/jardin/*.md.
const RULES = [
 {
  "id": "git-force-push",
  "pattern": "\\bgit\\b[^;&|]*\\bpush\\b[^;&|]*(\\s--force(?!-with-lease|-if-includes)\\b|\\s-[a-zA-Z]*f[a-zA-Z]*\\b|\\s\\+[\\w./-]+)",
  "reason": "push forzado: reescribe la historia remota y puede borrar trabajo de otros (usa --force-with-lease si de verdad hace falta)"
 },
 {
  "id": "git-delete-protected-branch",
  "pattern": "\\bgit\\b[^;&|]*\\b(push\\b[^;&|]*(--delete\\s+|\\s:)|branch\\s+[^;&|]*-D\\s+)(main|master|develop|production|prod|release)\\b",
  "reason": "borrar una rama protegida (main/master/develop/producción)"
 },
 {
  "id": "git-reset-hard",
  "pattern": "\\bgit\\s+reset\\b[^;&|]*--hard\\b",
  "reason": "git reset --hard descarta cambios locales sin posibilidad de recuperarlos"
 },
 {
  "id": "git-clean-force",
  "pattern": "\\bgit\\s+clean\\b[^;&|]*\\s-[a-zA-Z]*f",
  "reason": "git clean -f borra archivos no versionados de forma permanente"
 },
 {
  "id": "git-discard-all",
  "pattern": "\\bgit\\s+(checkout\\s+(--\\s+)?|restore\\s+)\\.(?=\\s|$|;|&|\\|)",
  "reason": "descarta todos los cambios locales sin confirmar"
 },
 {
  "id": "git-rewrite-history",
  "pattern": "\\bgit\\s+(filter-branch|filter-repo)\\b",
  "reason": "reescritura masiva de la historia del repositorio"
 },
 {
  "id": "rm-rf-root",
  "pattern": "\\brm\\s+(-[a-zA-Z]+\\s+|--[a-z-]+\\s+)*(-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*|--recursive\\s+--force|--force\\s+--recursive|-r\\s+-f|-f\\s+-r)\\s+(--\\s+)?[\"']?(\\/\\*?|~\\/?|\\$HOME\\/?|\\.\\/?|\\.\\.\\/?|\\*|[A-Za-z]:\\\\?\\*?|\\\\)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "rm -rf sobre la raíz, el home, el directorio actual o un comodín"
 },
 {
  "id": "rm-no-preserve-root",
  "pattern": "--no-preserve-root",
  "reason": "borrado recursivo de la raíz del sistema"
 },
 {
  "id": "powershell-remove-root",
  "pattern": "\\b(Remove-Item|ri)\\b(?=[^;&|]*-Recurse)[^;&|]*\\s[\"']?(\\/\\*?|~\\/?|\\$HOME\\/?|\\.\\/?|\\.\\.\\/?|\\*|[A-Za-z]:\\\\?\\*?|\\\\)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "Remove-Item -Recurse sobre la raíz, el home, el directorio actual o un comodín"
 },
 {
  "id": "cmd-rd-root",
  "pattern": "\\b(rd|rmdir|del|erase)\\s+(\\/[sqf]\\s+)+[\"']?([A-Za-z]:\\\\?|\\\\|\\*|\\.)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "borrado recursivo de una unidad o del directorio actual (cmd)"
 },
 {
  "id": "format-disk",
  "pattern": "(\\bformat\\s+[A-Za-z]:|\\bmkfs(\\.\\w+)?\\b|\\bdd\\b[^;&|]*\\bof=\\/dev\\/(sd|hd|nvme|disk|mmcblk)|\\bdiskpart\\b|\\bFormat-Volume\\b|\\bClear-Disk\\b)",
  "reason": "formatear o sobrescribir un disco"
 },
 {
  "id": "chmod-root",
  "pattern": "\\bch(mod|own)\\s+-R\\s+\\S+\\s+\\/(?=\\s|$|;|&|\\|)",
  "reason": "cambiar permisos/dueño recursivamente desde la raíz"
 },
 {
  "id": "sql-drop",
  "pattern": "\\bdrop\\s+(database|schema|table|collection|keyspace)\\b",
  "reason": "DROP de una base de datos, esquema o tabla"
 },
 {
  "id": "sql-truncate",
  "pattern": "\\btruncate\\s+(table\\s+)?[\\w.\"\\[\\]\\x60]+",
  "reason": "TRUNCATE borra todos los datos de la tabla"
 },
 {
  "id": "sql-delete-without-where",
  "pattern": "\\bdelete\\s+from\\s+[\\w.\"\\[\\]\\x60]+\\s*(;|\"|'|$|\\)|--)",
  "reason": "DELETE sin WHERE borra todas las filas"
 },
 {
  "id": "sql-update-without-where",
  "pattern": "\\bupdate\\s+[\\w.\"\\[\\]\\x60]+\\s+set\\b(?![^;]*\\bwhere\\b)[^;]*(;|$)",
  "reason": "UPDATE sin WHERE modifica todas las filas"
 },
 {
  "id": "db-tool-drop",
  "pattern": "(\\bdropdb\\b|\\bdotnet\\s+ef\\s+database\\s+drop\\b|\\bdotnet\\s+ef\\s+database\\s+update\\s+0\\b|\\bprisma\\s+migrate\\s+reset\\b|\\bprisma\\s+db\\s+push\\b[^;&|]*(--force-reset|--accept-data-loss)|\\b(rails|rake)\\s+db:(drop|reset|purge|schema:load)\\b|\\bartisan\\s+(migrate:(fresh|reset)|db:wipe)\\b|\\bsequelize\\s+db:drop\\b|\\btypeorm\\s+schema:drop\\b|\\bknex\\s+migrate:rollback\\b[^;&|]*--all|\\bdrizzle-kit\\s+drop\\b|\\bdropDatabase\\s*\\(|\\bdb\\.\\w+\\.drop\\s*\\(|\\bFLUSHALL\\b|\\bFLUSHDB\\b|\\bmongosh?\\b[^;&|]*--eval[^;&|]*drop)",
  "reason": "comando que borra o reinicia una base de datos"
 },
 {
  "id": "infra-destroy",
  "pattern": "(\\bterraform\\s+(destroy|apply\\b[^;&|]*-destroy)\\b|\\btofu\\s+destroy\\b|\\bpulumi\\s+destroy\\b|\\bcdk\\s+destroy\\b|\\bkubectl\\s+delete\\s+(ns|namespace|namespaces|all|pv|pvc|--all)\\b|\\bhelm\\s+uninstall\\b|\\baz\\s+(group|sql\\s+db|sql\\s+server|cosmosdb|storage\\s+account)\\s+delete\\b|\\baws\\s+(s3\\s+rb\\b[^;&|]*--force|s3\\s+rm\\b[^;&|]*--recursive|rds\\s+delete-db|dynamodb\\s+delete-table|cloudformation\\s+delete-stack)|\\bgcloud\\s+(projects|sql\\s+instances)\\s+delete\\b|\\bdocker\\s+(system|volume)\\s+prune\\b[^;&|]*(-a\\b|--all|--volumes)|\\bvercel\\s+(remove|rm)\\b|\\bgh\\s+repo\\s+delete\\b|\\bnpm\\s+unpublish\\b)",
  "reason": "destruir infraestructura, recursos en la nube, repositorios o paquetes publicados"
 }
];
const ALLOW = [];
const WEEDS = [];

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
function collectTexts(input) {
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
function stripInertContent(text) {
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
function findViolation(texts, rules, allow) {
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

function blockMessage(hit) {
  const cmd = hit.text.length > 300 ? hit.text.slice(0, 300) + "…" : hit.text;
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
function collectWrites(input) {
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
function globToRegExp(glob) {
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

function weedApplies(weed, path) {
  if (!weed.globs || !weed.globs.length) return true;
  const p = String(path).replace(/\\/g, "/");
  return weed.globs.some((g) => globToRegExp(g).test(p));
}

/** Primera mala hierba que aparece en lo que se va a escribir, o null. */
function findWeed(writes, weeds) {
  for (const w of writes) {
    for (const weed of weeds) {
      if (!weedApplies(weed, w.path)) continue;
      const m = new RegExp(weed.pattern, weed.flags || "").exec(w.text);
      if (m) {
        const line = w.text.slice(0, m.index).split("\n").length;
        const snippet = w.text.split("\n")[line - 1].trim().slice(0, 200);
        return { weed, path: w.path, snippet };
      }
    }
  }
  return null;
}

function weedMessage(hit) {
  return (
    `BLOQUEADO por el jardín de arnes (${hit.weed.id}): ${hit.weed.title}.\n` +
    `Archivo: ${hit.path}\nTexto: ${hit.snippet}\n` +
    `Forma correcta: ${hit.weed.fix}\n` +
    `Es una mala práctica prohibida en este proyecto. Reescribe el cambio de la forma correcta; ` +
    `no la disfraces para esquivar el patrón.`
  );
}

/** Respuesta de bloqueo en el formato de cada agente. `msg` sustituye al mensaje del guardián. */
function blockResponse(agent, hit, message) {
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

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

// OpenCode 1.x
export const ArnesGuardian = async () => ({
  "tool.execute.before": async (input, output) => {
    const hit = findViolation(collectTexts({ args: output && output.args }), RULES, ALLOW);
    if (hit) throw new Error(blockMessage(hit));
    const weed = findWeed(collectWrites({ args: output && output.args }), WEEDS);
    if (weed) throw new Error(weedMessage(weed));
  },
});

// OpenCode 2.x
export default {
  id: "arnes-guardian",
  server: ArnesGuardian,
  setup: async (ctx) => {
    const regs = [];
    try {
      if (ctx && ctx.permission && typeof ctx.permission.hook === "function") {
        regs.push(
          await ctx.permission.hook("evaluate", async (req) => {
            const hit = findViolation(strings(req && req.resources), RULES, ALLOW);
            if (hit) {
              req.effect = "deny";
              req.message = blockMessage(hit);
            }
          }),
        );
      }
      if (ctx && ctx.tool && typeof ctx.tool.hook === "function") {
        regs.push(
          await ctx.tool.hook("execute.before", async (req) => {
            const hit = findViolation(collectTexts({ input: req && req.input }), RULES, ALLOW);
            if (hit) throw new Error(blockMessage(hit));
            const weed = findWeed(collectWrites({ input: req && req.input }), WEEDS);
            if (weed) throw new Error(weedMessage(weed));
          }),
        );
      }
    } catch (e) {
      console.warn("[arnes-guardian] no se pudo registrar:", e && e.message);
    }
    return async () => {
      for (const r of regs) {
        try {
          await (r && r.dispose && r.dispose());
        } catch {}
      }
    };
  },
};
