#!/usr/bin/env node
// Generado por arnes — guardián de operaciones destructivas. No editar:
// configúralo en .arnes/arnes.yaml (guardian.*) y las malas hierbas en .arnes/jardin/*.md.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
const RULES = [
 {
  "id": "git-force-push",
  "category": "git",
  "pattern": "\\bgit\\b[^;&|]*\\bpush\\b[^;&|]*(\\s--force(?!-with-lease|-if-includes)\\b|\\s-[a-zA-Z]*f[a-zA-Z]*\\b|\\s\\+[\\w./-]+)",
  "reason": "push forzado: reescribe la historia remota y puede borrar trabajo de otros (usa --force-with-lease si de verdad hace falta)"
 },
 {
  "id": "git-delete-protected-branch",
  "category": "git",
  "pattern": "\\bgit\\b[^;&|]*\\b(push\\b[^;&|]*(--delete\\s+|\\s:)|branch\\s+[^;&|]*-D\\s+)(main|master|develop|production|prod|release)\\b",
  "reason": "borrar una rama protegida (main/master/develop/producción)"
 },
 {
  "id": "git-reset-hard",
  "category": "git",
  "pattern": "\\bgit\\s+reset\\b[^;&|]*--hard\\b",
  "reason": "git reset --hard descarta cambios locales sin posibilidad de recuperarlos"
 },
 {
  "id": "git-clean-force",
  "category": "git",
  "pattern": "\\bgit\\s+clean\\b[^;&|]*\\s-[a-zA-Z]*f",
  "reason": "git clean -f borra archivos no versionados de forma permanente"
 },
 {
  "id": "git-discard-all",
  "category": "git",
  "pattern": "\\bgit\\s+(checkout\\s+(--\\s+)?|restore\\s+)\\.(?=\\s|$|;|&|\\|)",
  "reason": "descarta todos los cambios locales sin confirmar"
 },
 {
  "id": "git-rewrite-history",
  "category": "git",
  "pattern": "\\bgit\\s+(filter-branch|filter-repo)\\b",
  "reason": "reescritura masiva de la historia del repositorio"
 },
 {
  "id": "rm-rf-root",
  "category": "archivos",
  "pattern": "\\brm\\s+(-[a-zA-Z]+\\s+|--[a-z-]+\\s+)*(-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*|--recursive\\s+--force|--force\\s+--recursive|-r\\s+-f|-f\\s+-r)\\s+(--\\s+)?[\"']?(\\/\\*?|~\\/?|\\$HOME\\/?|\\.\\/?|\\.\\.\\/?|\\*|[A-Za-z]:\\\\?\\*?|\\\\)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "rm -rf sobre la raíz, el home, el directorio actual o un comodín"
 },
 {
  "id": "rm-no-preserve-root",
  "category": "archivos",
  "pattern": "--no-preserve-root",
  "reason": "borrado recursivo de la raíz del sistema"
 },
 {
  "id": "powershell-remove-root",
  "category": "archivos",
  "pattern": "\\b(Remove-Item|ri)\\b(?=[^;&|]*-Recurse)[^;&|]*\\s[\"']?(\\/\\*?|~\\/?|\\$HOME\\/?|\\.\\/?|\\.\\.\\/?|\\*|[A-Za-z]:\\\\?\\*?|\\\\)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "Remove-Item -Recurse sobre la raíz, el home, el directorio actual o un comodín"
 },
 {
  "id": "cmd-rd-root",
  "category": "archivos",
  "pattern": "\\b(rd|rmdir|del|erase)\\s+(\\/[sqf]\\s+)+[\"']?([A-Za-z]:\\\\?|\\\\|\\*|\\.)[\"']?(?=\\s|$|;|&|\\|)",
  "reason": "borrado recursivo de una unidad o del directorio actual (cmd)"
 },
 {
  "id": "format-disk",
  "category": "archivos",
  "pattern": "(\\bformat\\s+[A-Za-z]:|\\bmkfs(\\.\\w+)?\\b|\\bdd\\b[^;&|]*\\bof=\\/dev\\/(sd|hd|nvme|disk|mmcblk)|\\bdiskpart\\b|\\bFormat-Volume\\b|\\bClear-Disk\\b)",
  "reason": "formatear o sobrescribir un disco"
 },
 {
  "id": "chmod-root",
  "category": "archivos",
  "pattern": "\\bch(mod|own)\\s+-R\\s+\\S+\\s+\\/(?=\\s|$|;|&|\\|)",
  "reason": "cambiar permisos/dueño recursivamente desde la raíz"
 },
 {
  "id": "sql-drop",
  "category": "db",
  "pattern": "\\bdrop\\s+(database|schema|table|collection|keyspace)\\b",
  "reason": "DROP de una base de datos, esquema o tabla"
 },
 {
  "id": "sql-truncate",
  "category": "db",
  "pattern": "\\btruncate\\s+(table\\s+)?[\\w.\"\\[\\]\\x60]+",
  "reason": "TRUNCATE borra todos los datos de la tabla"
 },
 {
  "id": "sql-delete-without-where",
  "category": "db",
  "pattern": "\\bdelete\\s+from\\s+[\\w.\"\\[\\]\\x60]+\\s*(;|\"|'|$|\\)|--)",
  "reason": "DELETE sin WHERE borra todas las filas"
 },
 {
  "id": "sql-update-without-where",
  "category": "db",
  "pattern": "\\bupdate\\s+[\\w.\"\\[\\]\\x60]+\\s+set\\b(?![^;]*\\bwhere\\b)[^;]*(;|$)",
  "reason": "UPDATE sin WHERE modifica todas las filas"
 },
 {
  "id": "db-tool-drop",
  "category": "db",
  "pattern": "(\\bdropdb\\b|\\bdotnet\\s+ef\\s+database\\s+drop\\b|\\bdotnet\\s+ef\\s+database\\s+update\\s+0\\b|\\bprisma\\s+migrate\\s+reset\\b|\\bprisma\\s+db\\s+push\\b[^;&|]*(--force-reset|--accept-data-loss)|\\b(rails|rake)\\s+db:(drop|reset|purge|schema:load)\\b|\\bartisan\\s+(migrate:(fresh|reset)|db:wipe)\\b|\\bsequelize\\s+db:drop\\b|\\btypeorm\\s+schema:drop\\b|\\bknex\\s+migrate:rollback\\b[^;&|]*--all|\\bdrizzle-kit\\s+drop\\b|\\bdropDatabase\\s*\\(|\\bdb\\.\\w+\\.drop\\s*\\(|\\bFLUSHALL\\b|\\bFLUSHDB\\b|\\bmongosh?\\b[^;&|]*--eval[^;&|]*drop)",
  "reason": "comando que borra o reinicia una base de datos"
 },
 {
  "id": "infra-destroy",
  "category": "infra",
  "pattern": "(\\bterraform\\s+(destroy|apply\\b[^;&|]*-destroy)\\b|\\btofu\\s+destroy\\b|\\bpulumi\\s+destroy\\b|\\bcdk\\s+destroy\\b|\\bkubectl\\s+delete\\s+(ns|namespace|namespaces|all|pv|pvc|--all)\\b|\\bhelm\\s+uninstall\\b|\\baws\\s+(s3\\s+rb\\b[^;&|]*--force|s3\\s+rm\\b[^;&|]*--recursive|rds\\s+delete-db|dynamodb\\s+delete-table|cloudformation\\s+delete-stack)|\\bgcloud\\s+(projects|sql\\s+instances)\\s+delete\\b|\\bdocker\\s+(system|volume)\\s+prune\\b[^;&|]*(-a\\b|--all|--volumes)|\\bvercel\\s+(remove|rm)\\b|\\bgh\\s+repo\\s+delete\\b|\\bnpm\\s+unpublish\\b)",
  "reason": "destruir infraestructura, recursos en la nube, repositorios o paquetes publicados"
 },
 {
  "id": "azure-destroy",
  "category": "infra",
  "pattern": "(\\baz\\s+(?:[a-z][\\w-]*\\s+){1,5}(delete|delete-batch|purge)\\b|\\baz\\s+rest\\b[^;&|]*--method\\s+delete\\b|\\bazd\\s+down\\b|\\baz\\s+deployment\\s+\\w+\\s+create\\b[^;&|]*--mode\\s+complete\\b)",
  "reason": "borrar recursos o datos en Azure"
 },
 {
  "id": "cloud-change",
  "category": "nube",
  "pattern": "(\\baz\\s+(?!(?:login|logout|account|extension|config|bicep|cloud|version|upgrade|find|interactive)\\b)(?:[a-z][\\w-]*\\s+){1,5}(create|create-for-rbac|update|set|scale|swap|start|stop|restart|deploy|up|import|restore|failover)\\b|\\baz\\s+rest\\b[^;&|]*--method\\s+(put|post|patch)\\b|\\bazd\\s+(up|provision|deploy)\\b|\\b(terraform|tofu)\\s+apply\\b|\\bpulumi\\s+up\\b|\\bcdk\\s+deploy\\b)",
  "reason": "crear o cambiar recursos en la nube"
 }
];
const ALLOW = [];
const WEEDS = [
 {
  "id": "catch-vacio",
  "title": "Nada de errores tragados en silencio (catch vacío)",
  "pattern": "catch\\s*(\\([^)]*\\))?\\s*\\{\\s*\\}|except[^:\\n]*:\\s*pass\\b(?![ \\t]*#)",
  "globs": [
   "**/*.ts",
   "**/*.tsx",
   "**/*.js",
   "**/*.jsx",
   "**/*.mjs",
   "**/*.cjs",
   "**/*.cs",
   "**/*.java",
   "**/*.kt",
   "**/*.php",
   "**/*.py",
   "**/*.html",
   "**/*.vue",
   "**/*.svelte"
  ],
  "exclude": [
   "**/*.md",
   "test/**",
   "tests/**",
   "**/test/**",
   "**/tests/**",
   "**/__tests__/**",
   "**/*.test.*",
   "**/*.spec.*",
   "**/*_test.*",
   "**/*.Tests/**",
   "**/*Tests/**"
  ],
  "fix": "Maneja el error (reintenta, devuelve un resultado de error o regístralo con contexto). Si de verdad debe ignorarse, deja un comentario dentro del bloque con el motivo."
 },
 {
  "id": "eval",
  "title": "Nada de eval ni de construir código desde texto",
  "pattern": "(?<![\\w.$])eval\\s*\\(|\\bnew\\s+Function\\s*\\(",
  "globs": [
   "**/*.ts",
   "**/*.tsx",
   "**/*.js",
   "**/*.jsx",
   "**/*.mjs",
   "**/*.cjs",
   "**/*.py",
   "**/*.html",
   "**/*.vue",
   "**/*.svelte",
   "**/*.php"
  ],
  "exclude": [
   "**/*.md",
   "test/**",
   "tests/**",
   "**/test/**",
   "**/tests/**",
   "**/__tests__/**",
   "**/*.test.*",
   "**/*.spec.*",
   "**/*_test.*",
   "**/*.Tests/**",
   "**/*Tests/**"
  ],
  "fix": "Usa una estructura de datos (JSON.parse, un mapa de funciones, un parser) en vez de ejecutar texto como código."
 },
 {
  "id": "secreto-en-codigo",
  "title": "Nada de claves ni secretos escritos en el código",
  "pattern": "AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\\bgh[pousr]_[A-Za-z0-9]{36}\\b|\\bgithub_pat_[A-Za-z0-9_]{60,}|\\bxox[abposr]-[A-Za-z0-9-]{10,}|\\bsk-[A-Za-z0-9_-]{32,}|\\bsk_live_[A-Za-z0-9]{24,}",
  "exclude": [
   "**/.env",
   "**/.env.local",
   "**/.env.*.local",
   "**/*.md",
   "test/**",
   "tests/**",
   "**/test/**",
   "**/tests/**",
   "**/__tests__/**",
   "**/*.test.*",
   "**/*.spec.*",
   "**/*_test.*",
   "**/*.Tests/**",
   "**/*Tests/**"
  ],
  "fix": "Lee el secreto de una variable de entorno o del gestor de secretos (Key Vault, Secrets Manager…) y deja en el repo solo un .env.example sin valores reales."
 },
 {
  "id": "sql-concatenado",
  "title": "Nada de SQL armado pegando texto",
  "pattern": "\"(?:SELECT\\b[^\"\\n]*\\bFROM|INSERT\\s+INTO|UPDATE\\s+[\\w.\\[\\]]+\\s+SET|DELETE\\s+FROM)\\b[^\"\\n]*\"\\s*(?:\\+|\\.|%)\\s*(?![\\s\\\"'])|'(?:SELECT\\b[^'\\n]*\\bFROM|INSERT\\s+INTO|UPDATE\\s+[\\w.\\[\\]]+\\s+SET|DELETE\\s+FROM)\\b[^'\\n]*'\\s*(?:\\+|\\.|%)\\s*(?![\\s\\\"'])|(?<![\\w.])`(?:SELECT\\b[^`]*\\bFROM|INSERT\\s+INTO|UPDATE\\s+[\\w.\\[\\]]+\\s+SET|DELETE\\s+FROM)\\b[^`]*\\$\\{|(?<!(?:FromSql|FromSqlInterpolated|ExecuteSql|ExecuteSqlInterpolated|SqlQuery)(?:Async)?\\(\\s*)\\$@?\"(?:SELECT\\b[^\"\\n]*\\bFROM|INSERT\\s+INTO|UPDATE\\s+[\\w.\\[\\]]+\\s+SET|DELETE\\s+FROM)\\b[^\"\\n]*\\{|\\b[rRbB]?[fF][rR]?(?:\\\"{1,3}|'{1,3})(?:SELECT\\b[^\\n]*\\bFROM|INSERT\\s+INTO|UPDATE\\s+[\\w.\\[\\]]+\\s+SET|DELETE\\s+FROM)\\b[^\\n]*?\\{|Sprintf\\(\\s*[\\\"`](?:SELECT|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\b",
  "globs": [
   "**/*.ts",
   "**/*.tsx",
   "**/*.js",
   "**/*.jsx",
   "**/*.mjs",
   "**/*.cjs",
   "**/*.cs",
   "**/*.java",
   "**/*.kt",
   "**/*.py",
   "**/*.php",
   "**/*.go"
  ],
  "exclude": [
   "**/*.md",
   "test/**",
   "tests/**",
   "**/test/**",
   "**/tests/**",
   "**/__tests__/**",
   "**/*.test.*",
   "**/*.spec.*",
   "**/*_test.*",
   "**/*.Tests/**",
   "**/*Tests/**"
  ],
  "fix": "Usa consultas parametrizadas (placeholders ?, @p o $1), el ORM, o una plantilla que parametrice (sql`…` etiquetada, FromSqlInterpolated de EF Core)."
 },
 {
  "id": "tls-desactivado",
  "title": "Nada de desactivar la verificación de certificados TLS",
  "pattern": "rejectUnauthorized\\s*:\\s*false|\\bverify\\s*=\\s*False\\b|InsecureSkipVerify\\s*:\\s*true|ServerCertificateCustomValidationCallback[^;\\n]*=>\\s*true|DangerousAcceptAnyServerCertificateValidator|\\bssl\\.CERT_NONE\\b|danger_accept_invalid_certs\\(\\s*true|NODE_TLS_REJECT_UNAUTHORIZED\\s*=\\s*[\\\"']?0",
  "exclude": [
   "**/*.md",
   "test/**",
   "tests/**",
   "**/test/**",
   "**/tests/**",
   "**/__tests__/**",
   "**/*.test.*",
   "**/*.spec.*",
   "**/*_test.*",
   "**/*.Tests/**",
   "**/*Tests/**"
  ],
  "fix": "Confía en la CA correcta (añade el certificado raíz o usa el del sistema) en vez de apagar la verificación."
 },
 {
  "id": "sin-implementar-js",
  "title": "Nada de funciones que lanzan \"not implemented\"",
  "pattern": "throw\\s+new\\s+Error\\(\\s*['\"`](not implemented|no implementado|todo|pendiente)",
  "globs": [
   "**/*.ts",
   "**/*.tsx",
   "**/*.js",
   "**/*.mjs"
  ],
  "fix": "Implementa la función completa. Si falta una decisión o un recurso, pregunta al usuario antes de dejar el hueco."
 },
 {
  "id": "sin-implementar",
  "title": "Nada de métodos sin implementar (NotImplementedException)",
  "pattern": "throw\\s+new\\s+(System\\.)?NotImplementedException",
  "globs": [
   "**/*.cs"
  ],
  "fix": "Implementa el método completo. Si de verdad falta una decisión o un recurso, pregunta al usuario antes de dejar el hueco."
 },
 {
  "id": "dialogos-nativos",
  "title": "Nada de confirm/alert/prompt del navegador en la interfaz",
  "pattern": "(^|[^\\w.])(confirm|alert|prompt)\\(",
  "globs": [
   "src/ui/**"
  ],
  "fix": "Usa ask({ title, body, ok, danger }) para confirmar y flash(texto) para avisar."
 }
];
const WEED_OPTS = {
  cwd: process.cwd(),
  prior: (p) => {
    try {
      return readFileSync(resolve(process.cwd(), p), "utf8");
    } catch {
      return ""; // archivo nuevo: todo es nuevo
    }
  },
};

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
  const p = String(path).replace(/\\/g, "/");
  if (weed.exclude && weed.exclude.some((g) => globToRegExp(g).test(p))) return false;
  if (!weed.globs || !weed.globs.length) return true;
  return weed.globs.some((g) => globToRegExp(g).test(p));
}

/** Ruta dentro del repo: las IAs mandan rutas absolutas y los globs (`test/**`) son relativos. */
function relativePath(path, cwd) {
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
function findWeed(writes, weeds, opts = {}) {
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

// ---------- Actividad: qué hace cada sesión (lo lee la planta de la interfaz) ----------

const cut = (s, n) => (s == null ? undefined : String(s).slice(0, n));

/**
 * Resumen de una acción para la planta: quién (agente y sesión), dónde, qué herramienta y, si
 * el guardián o el jardín la pararon, por qué. Solo datos cortos: nunca el contenido de archivos.
 */
function activityEvent(agent, input, hit, weedHit, now) {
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

const agent = process.argv[2] || "claude";

/** Anota la acción para la planta de la interfaz. Nunca frena el trabajo si falla. */
function record(input, hit, weed) {
  try {
    const ev = activityEvent(agent, input, hit, weed, Date.now());
    if (!ev.session) ev.session = "p" + process.ppid;
    const dir = process.env.ARNES_ACTIVIDAD || join(homedir(), ".arnes", ".state", "actividad");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, (agent + "-" + ev.session).replace(/[^\w.-]/g, "_") + ".jsonl");
    const line = JSON.stringify(ev) + "\n";
    let big = false;
    try { big = statSync(file).size > 512 * 1024; } catch { /* aún no existe: se crea abajo */ }
    if (big) writeFileSync(file, line); else appendFileSync(file, line);
  } catch { /* anotar la actividad es opcional: nunca debe impedir que el hook decida */ }
}
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch {
    process.exit(0);
  }
  try {
    const hit = findViolation(collectTexts(input), RULES, ALLOW);
    const weed = hit ? null : findWeed(collectWrites(input), WEEDS, WEED_OPTS);
    record(input, hit, weed);
    if (!hit && !weed) process.exit(0);
    const r = blockResponse(agent, hit, weed && weedMessage(weed));
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    process.exitCode = r.code;
  } catch (e) {
    // Un fallo interno del guardián no debe frenar todo el trabajo.
    process.stderr.write("arnes-guardian: error interno (" + (e && e.message) + "), se permite la acción");
    process.exitCode = 0;
  }
});
