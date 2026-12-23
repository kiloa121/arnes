// Modelo canónico del arnés. Todo lo que el usuario escribe en `.arnes/` se
// valida contra estos esquemas y se convierte al modelo "resuelto" que
// consumen los adaptadores de cada agente.
import { z } from "zod";

// Gemini CLI fue reemplazado por Antigravity CLI (jun 2026); Cursor sigue leyendo .cursor/ tras pasar a Grok Build.
export const TARGET_IDS = ["claude", "codex", "opencode", "cursor", "antigravity", "copilot"] as const;
export type TargetId = (typeof TARGET_IDS)[number];
export const TargetIdSchema = z.enum(TARGET_IDS);

/** Herramientas canónicas; cada adaptador las traduce a sus nombres nativos. */
export const TOOL_IDS = ["read", "edit", "write", "bash", "search", "web", "mcp", "task"] as const;
export type ToolId = (typeof TOOL_IDS)[number];

/** Eventos de hook canónicos (mínimo común denominador entre agentes). */
export const HOOK_EVENTS = [
  "session-start",
  "prompt-submit",
  "pre-tool",
  "post-tool",
  "stop",
  "session-end",
] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

const targetsField = z.array(TargetIdSchema).optional();

// ---------- arnes.yaml ----------

export const McpServerSchema = z
  .object({
    transport: z.enum(["stdio", "http"]).optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    url: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    targets: targetsField,
  })
  .refine((s) => Boolean(s.command) !== Boolean(s.url), {
    message: "un servidor MCP necesita `command` (stdio) o `url` (http), no ambos",
  });
export type McpServerInput = z.infer<typeof McpServerSchema>;

export const HookSchema = z.object({
  id: z.string().optional(),
  event: z.enum(HOOK_EVENTS),
  /** Herramienta canónica (o regex nativa) a la que aplica en pre/post-tool. */
  matcher: z.string().optional(),
  command: z.string(),
  timeout: z.number().int().positive().optional(),
  description: z.string().optional(),
  targets: targetsField,
});
export type HookInput = z.infer<typeof HookSchema>;

/**
 * Patrones canónicos: `herramienta(argumento)`, p. ej.
 *   bash(git status*)   read(.env*)   edit(src/**)   web(*)
 */
export const PermissionsSchema = z.object({
  allow: z.array(z.string()).default([]),
  ask: z.array(z.string()).default([]),
  deny: z.array(z.string()).default([]),
});

export const ConfigSchema = z.object({
  version: z.literal(1).default(1),
  /** Agentes para los que se genera configuración. */
  targets: z.array(TargetIdSchema).optional(),
  /** Perfiles a heredar (nombre en ~/.arnes/profiles o ruta relativa). */
  extends: z.array(z.string()).default([]),
  /** Si true, los archivos generados se añaden a un bloque gestionado de .gitignore. */
  gitignore: z.boolean().optional(),
  /** Alias de modelo -> modelo nativo por agente. */
  models: z.record(z.string(), z.partialRecord(TargetIdSchema, z.string())).default({}),
  mcp: z.record(z.string(), McpServerSchema.nullable()).default({}),
  hooks: z.array(HookSchema).default([]),
  permissions: PermissionsSchema.partial().default({}),
  /** Cerebro: memoria persistente en .arnes/brain/ (ver docs/CEREBRO.md). */
  brain: z
    .object({
      enabled: z.boolean().optional(),
      /** Recordar registrar lo aprendido al terminar (Claude/Codex). */
      reminder: z.boolean().optional(),
    })
    .default({}),
  /** Guardián: bloquea operaciones destructivas en todas las IAs. */
  guardian: z
    .object({
      enabled: z.boolean().optional(),
      /** Reglas extra: regex sobre el comando o la consulta. */
      block: z
        .array(z.object({ id: z.string().optional(), pattern: z.string(), reason: z.string() }))
        .default([]),
      /** Excepciones (regex). Si un comando coincide, no se bloquea. */
      allow: z.array(z.string()).default([]),
      /** Desactivar reglas integradas por id. */
      disable: z.array(z.string()).default([]),
    })
    .default({ block: [], allow: [], disable: [] }),
  /** Quitar elementos heredados de perfiles, por id. */
  disable: z
    .object({
      rules: z.array(z.string()).default([]),
      skills: z.array(z.string()).default([]),
      agents: z.array(z.string()).default([]),
      commands: z.array(z.string()).default([]),
      hooks: z.array(z.string()).default([]),
    })
    .partial()
    .default({}),
  /**
   * Vía de escape: contenido nativo que se fusiona (deep merge) en un archivo
   * generado, indexado por ruta. Ej: { ".claude/settings.json": { model: "opus" } }.
   * Sirve para JSON y TOML; si el archivo no se genera, se crea.
   */
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
});
export type ConfigInput = z.infer<typeof ConfigSchema>;

// ---------- frontmatter de archivos markdown ----------

export const RuleFrontmatter = z.object({
  description: z.string().optional(),
  /** Regla raíz: va al archivo de instrucciones principal (AGENTS.md / CLAUDE.md...). */
  root: z.boolean().optional(),
  /** Si se define, la regla aplica solo a esos paths (si el agente lo soporta). */
  globs: z.array(z.string()).optional(),
  targets: targetsField,
});

/** Mala hierba del jardín: una mala práctica que no se puede volver a escribir. */
export const WeedFrontmatter = z.object({
  title: z.string().min(1),
  /** Expresión regular (sintaxis de JavaScript) que reconoce la mala práctica. */
  pattern: z.string().min(1).refine((p) => {
    try {
      new RegExp(p);
      return true;
    } catch {
      return false;
    }
  }, "expresión regular inválida"),
  /** "i" para no distinguir mayúsculas. */
  flags: z.string().regex(/^[imsu]*$/).optional(),
  // Archivos a los que aplica (p. ej. "src/**/*.ts"); sin globs, a todos.
  globs: z.array(z.string()).optional(),
  // Archivos que nunca cuentan aunque casen los globs (p. ej. tests o docs que citan el patrón).
  exclude: z.array(z.string()).optional(),
  /** Cómo se hace bien (se muestra al bloquear). */
  fix: z.string().min(1),
});

export const AgentFrontmatter = z.object({
  name: z.string().optional(),
  description: z.string(),
  model: z.string().optional(),
  tools: z.array(z.string()).optional(),
  targets: targetsField,
});

export const CommandFrontmatter = z.object({
  description: z.string(),
  "argument-hint": z.string().optional(),
  targets: targetsField,
});

// Agent Skills (agentskills.io): name debe coincidir con la carpeta.
export const SkillFrontmatter = z
  .object({
    name: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "name: minúsculas y guiones"),
    description: z.string().max(1024),
    targets: targetsField,
  })
  .passthrough();

// ---------- modelo resuelto ----------

export interface Provenance {
  /** Etiqueta de la capa: "repo", "profile:base", etc. */
  layer: string;
  /** Ruta absoluta del archivo de origen. */
  file: string;
}

export interface Rule {
  id: string;
  description?: string;
  root: boolean;
  globs?: string[];
  body: string;
  targets?: TargetId[];
  from: Provenance;
}

export interface Skill {
  id: string;
  description: string;
  /** Carpeta absoluta del skill (contiene SKILL.md y recursos). */
  dir: string;
  /** Archivos relativos a `dir`, en formato posix. */
  files: string[];
  targets?: TargetId[];
  from: Provenance;
}

export interface Agent {
  id: string;
  description: string;
  model?: string;
  tools?: string[];
  body: string;
  targets?: TargetId[];
  from: Provenance;
}

export interface Command {
  id: string;
  description: string;
  argumentHint?: string;
  body: string;
  targets?: TargetId[];
  from: Provenance;
}

export interface McpServer {
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  targets?: TargetId[];
  from: Provenance;
}

export interface Hook extends Omit<HookInput, "targets"> {
  targets?: TargetId[];
  from: Provenance;
}

export interface Weed {
  id: string;
  title: string;
  pattern: string;
  flags?: string;
  globs?: string[];
  exclude?: string[];
  fix: string;
  /** Por qué es mala (cuerpo del archivo). */
  body: string;
  from: Provenance;
}

export interface GuardRule {
  id: string;
  category: string;
  pattern: string;
  reason: string;
}

export interface BrainNote {
  kind: "decision" | "leccion";
  id: string;
  title: string;
  summary?: string;
  globs?: string[];
  tags?: string[];
  status?: string;
  /** "global" = sirve en todos los proyectos (candidata a promover al perfil). */
  scope?: string;
  /** Capa de origen: "repo" o "profile:<x>". */
  layer: string;
  /** Ruta relativa a la raíz del repo (solo notas del repo). */
  path?: string;
  date?: string;
}

export interface BrainTask {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "blocked" | "done";
  notes?: string;
  updated?: string;
}

export interface Brain {
  enabled: boolean;
  reminder: boolean;
  /** true si el repo tiene .arnes/brain/ */
  present: boolean;
  map?: string;
  notes: BrainNote[];
  qaCount: number;
  tasks: BrainTask[];
}

export interface Permissions {
  allow: string[];
  ask: string[];
  deny: string[];
}

export interface ResolvedHarness {
  root: string;
  targets: TargetId[];
  gitignore: boolean;
  models: Record<string, Partial<Record<TargetId, string>>>;
  rules: Rule[];
  skills: Skill[];
  agents: Agent[];
  commands: Command[];
  mcp: McpServer[];
  hooks: Hook[];
  permissions: Permissions;
  overrides: Record<string, Record<string, unknown>>;
  brain: Brain;
  guardian: { enabled: boolean; rules: GuardRule[]; allow: string[] };
  /** Malas hierbas: prácticas prohibidas en el código (`.arnes/jardin/`). */
  weeds: Weed[];
  /** Capas aplicadas, de la más general a la más específica. */
  layers: string[];
}

export function appliesTo(item: { targets?: TargetId[] }, target: TargetId): boolean {
  return !item.targets || item.targets.includes(target);
}
