// Reglas integradas del guardián: operaciones destructivas o irreversibles que
// una IA nunca debe ejecutar por su cuenta. Se evalúan sobre comandos de shell
// y consultas SQL/DB (no sobre el contenido de archivos que la IA edita, así
// que escribir una migración con DROP TABLE sí está permitido).
//
// Para desactivar una: `guardian.disable: [id]`. Para excepciones: `guardian.allow`.
import type { GuardRule } from "../core/schema.ts";

/** Objetivo "raíz": /, /*, ~, $HOME, ., .., *, C:\ … */
const ROOTISH = String.raw`(\/\*?|~\/?|\$HOME\/?|\.\/?|\.\.\/?|\*|[A-Za-z]:\\?\*?|\\)`;
const END = String.raw`(?=\s|$|;|&|\|)`;

export const BUILTIN_RULES: GuardRule[] = [
  // ---------------- git ----------------
  {
    id: "git-force-push",
    category: "git",
    pattern: String.raw`\bgit\b[^;&|]*\bpush\b[^;&|]*(\s--force(?!-with-lease|-if-includes)\b|\s-[a-zA-Z]*f[a-zA-Z]*\b|\s\+[\w./-]+)`,
    reason: "push forzado: reescribe la historia remota y puede borrar trabajo de otros (usa --force-with-lease si de verdad hace falta)",
  },
  {
    id: "git-delete-protected-branch",
    category: "git",
    pattern: String.raw`\bgit\b[^;&|]*\b(push\b[^;&|]*(--delete\s+|\s:)|branch\s+[^;&|]*-D\s+)(main|master|develop|production|prod|release)\b`,
    reason: "borrar una rama protegida (main/master/develop/producción)",
  },
  {
    id: "git-reset-hard",
    category: "git",
    pattern: String.raw`\bgit\s+reset\b[^;&|]*--hard\b`,
    reason: "git reset --hard descarta cambios locales sin posibilidad de recuperarlos",
  },
  {
    id: "git-clean-force",
    category: "git",
    pattern: String.raw`\bgit\s+clean\b[^;&|]*\s-[a-zA-Z]*f`,
    reason: "git clean -f borra archivos no versionados de forma permanente",
  },
  {
    id: "git-discard-all",
    category: "git",
    pattern: String.raw`\bgit\s+(checkout\s+(--\s+)?|restore\s+)\.${END}`,
    reason: "descarta todos los cambios locales sin confirmar",
  },
  {
    id: "git-rewrite-history",
    category: "git",
    pattern: String.raw`\bgit\s+(filter-branch|filter-repo)\b`,
    reason: "reescritura masiva de la historia del repositorio",
  },

  // ---------------- archivos / disco ----------------
  {
    id: "rm-rf-root",
    category: "archivos",
    pattern: String.raw`\brm\s+(-[a-zA-Z]+\s+|--[a-z-]+\s+)*(-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*|-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*|--recursive\s+--force|--force\s+--recursive|-r\s+-f|-f\s+-r)\s+(--\s+)?["']?${ROOTISH}["']?${END}`,
    reason: "rm -rf sobre la raíz, el home, el directorio actual o un comodín",
  },
  {
    id: "rm-no-preserve-root",
    category: "archivos",
    pattern: String.raw`--no-preserve-root`,
    reason: "borrado recursivo de la raíz del sistema",
  },
  {
    id: "powershell-remove-root",
    category: "archivos",
    pattern: String.raw`\b(Remove-Item|ri)\b(?=[^;&|]*-Recurse)[^;&|]*\s["']?${ROOTISH}["']?${END}`,
    reason: "Remove-Item -Recurse sobre la raíz, el home, el directorio actual o un comodín",
  },
  {
    id: "cmd-rd-root",
    category: "archivos",
    pattern: String.raw`\b(rd|rmdir|del|erase)\s+(\/[sqf]\s+)+["']?([A-Za-z]:\\?|\\|\*|\.)["']?${END}`,
    reason: "borrado recursivo de una unidad o del directorio actual (cmd)",
  },
  {
    id: "format-disk",
    category: "archivos",
    pattern: String.raw`(\bformat\s+[A-Za-z]:|\bmkfs(\.\w+)?\b|\bdd\b[^;&|]*\bof=\/dev\/(sd|hd|nvme|disk|mmcblk)|\bdiskpart\b|\bFormat-Volume\b|\bClear-Disk\b)`,
    reason: "formatear o sobrescribir un disco",
  },
  {
    id: "chmod-root",
    category: "archivos",
    pattern: String.raw`\bch(mod|own)\s+-R\s+\S+\s+\/${END}`,
    reason: "cambiar permisos/dueño recursivamente desde la raíz",
  },

  // ---------------- bases de datos ----------------
  {
    id: "sql-drop",
    category: "db",
    pattern: String.raw`\bdrop\s+(database|schema|table|collection|keyspace)\b`,
    reason: "DROP de una base de datos, esquema o tabla",
  },
  {
    id: "sql-truncate",
    category: "db",
    pattern: String.raw`\btruncate\s+(table\s+)?[\w."\[\]\x60]+`,
    reason: "TRUNCATE borra todos los datos de la tabla",
  },
  {
    id: "sql-delete-without-where",
    category: "db",
    pattern: String.raw`\bdelete\s+from\s+[\w."\[\]\x60]+\s*(;|"|'|$|\)|--)`,
    reason: "DELETE sin WHERE borra todas las filas",
  },
  {
    id: "sql-update-without-where",
    category: "db",
    pattern: String.raw`\bupdate\s+[\w."\[\]\x60]+\s+set\b(?![^;]*\bwhere\b)[^;]*(;|$)`,
    reason: "UPDATE sin WHERE modifica todas las filas",
  },
  {
    id: "db-tool-drop",
    category: "db",
    pattern: String.raw`(\bdropdb\b|\bdotnet\s+ef\s+database\s+drop\b|\bdotnet\s+ef\s+database\s+update\s+0\b|\bprisma\s+migrate\s+reset\b|\bprisma\s+db\s+push\b[^;&|]*(--force-reset|--accept-data-loss)|\b(rails|rake)\s+db:(drop|reset|purge|schema:load)\b|\bartisan\s+(migrate:(fresh|reset)|db:wipe)\b|\bsequelize\s+db:drop\b|\btypeorm\s+schema:drop\b|\bknex\s+migrate:rollback\b[^;&|]*--all|\bdrizzle-kit\s+drop\b|\bdropDatabase\s*\(|\bdb\.\w+\.drop\s*\(|\bFLUSHALL\b|\bFLUSHDB\b|\bmongosh?\b[^;&|]*--eval[^;&|]*drop)`,
    reason: "comando que borra o reinicia una base de datos",
  },

  // ---------------- nube / infraestructura ----------------
  {
    id: "infra-destroy",
    category: "infra",
    pattern: String.raw`(\bterraform\s+(destroy|apply\b[^;&|]*-destroy)\b|\btofu\s+destroy\b|\bpulumi\s+destroy\b|\bcdk\s+destroy\b|\bkubectl\s+delete\s+(ns|namespace|namespaces|all|pv|pvc|--all)\b|\bhelm\s+uninstall\b|\baws\s+(s3\s+rb\b[^;&|]*--force|s3\s+rm\b[^;&|]*--recursive|rds\s+delete-db|dynamodb\s+delete-table|cloudformation\s+delete-stack)|\bgcloud\s+(projects|sql\s+instances)\s+delete\b|\bdocker\s+(system|volume)\s+prune\b[^;&|]*(-a\b|--all|--volumes)|\bvercel\s+(remove|rm)\b|\bgh\s+repo\s+delete\b|\bnpm\s+unpublish\b)`,
    reason: "destruir infraestructura, recursos en la nube, repositorios o paquetes publicados",
  },
  {
    // Cualquier `az … delete|purge` (grupos, bases, cuentas, secretos, apps…), DELETE por la API REST,
    // `azd down` y despliegues en modo Complete (borran lo que no esté en la plantilla).
    id: "azure-destroy",
    category: "infra",
    pattern: String.raw`(\baz\s+(?:[a-z][\w-]*\s+){1,5}(delete|delete-batch|purge)\b|\baz\s+rest\b[^;&|]*--method\s+delete\b|\bazd\s+down\b|\baz\s+deployment\s+\w+\s+create\b[^;&|]*--mode\s+complete\b)`,
    reason: "borrar recursos o datos en Azure",
  },
  {
    // Crear o cambiar recursos vivos cuesta dinero o afecta servicios. Mirar (list, show, what-if, log)
    // y preparar la sesión (login, account set, extension, bicep build) no se tocan.
    id: "cloud-change",
    category: "nube",
    pattern: String.raw`(\baz\s+(?!(?:login|logout|account|extension|config|bicep|cloud|version|upgrade|find|interactive)\b)(?:[a-z][\w-]*\s+){1,5}(create|create-for-rbac|update|set|scale|swap|start|stop|restart|deploy|up|import|restore|failover)\b|\baz\s+rest\b[^;&|]*--method\s+(put|post|patch)\b|\bazd\s+(up|provision|deploy)\b|\b(terraform|tofu)\s+apply\b|\bpulumi\s+up\b|\bcdk\s+deploy\b)`,
    reason: "crear o cambiar recursos en la nube",
  },
];

export function effectiveRules(
  extra: { id?: string; pattern: string; reason: string }[],
  disabled: string[],
): GuardRule[] {
  const custom = extra.map((r, i) => ({ id: r.id ?? `custom-${i + 1}`, category: "propia", pattern: r.pattern, reason: r.reason }));
  return [...BUILTIN_RULES.filter((r) => !disabled.includes(r.id)), ...custom];
}
