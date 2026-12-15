// Piezas comunes a todos los adaptadores.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { renderBrainIndex } from "../core/brain.ts";
import { parseFrontmatter } from "../core/loader.ts";
import {
  appliesTo,
  type Command,
  type ResolvedHarness,
  type Rule,
  type Skill,
  type TargetId,
} from "../core/schema.ts";
import type { Feature, Fidelity, FidelityNote, GeneratedFile } from "../core/types.ts";

export const GENERATED_NOTICE =
  "Generado por arnes desde .arnes/ — no editar a mano: cambia la fuente y ejecuta `arnes sync`.";

/** Agentes que leen AGENTS.md de forma nativa. */
export const AGENTS_MD_READERS: TargetId[] = ["codex", "opencode", "cursor", "antigravity", "copilot"];

export class Notes {
  readonly list: FidelityNote[] = [];
  private readonly target: TargetId;
  constructor(target: TargetId) {
    this.target = target;
  }
  add(feature: Feature, item: string, fidelity: Fidelity, reason?: string): void {
    this.list.push({ target: this.target, feature, item, fidelity, reason });
  }
}

/**
 * Comando de un hook para un agente: sustituye `{agent}` y `{root}`.
 * Claude ejecuta los hooks desde cualquier cwd: se ancla a $CLAUDE_PROJECT_DIR.
 */
export function hookCommand(command: string, target: TargetId): string {
  const root = target === "claude" ? '"$CLAUDE_PROJECT_DIR"/' : "";
  return command.replaceAll("{agent}", target).replaceAll("{root}", root);
}

export const json = (v: unknown): string => JSON.stringify(v, null, 2) + "\n";

export function frontmatter(data: Record<string, unknown>, body: string): string {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
  const fm = Object.keys(clean).length ? `---\n${YAML.stringify(clean, { lineWidth: 0 })}---\n\n` : "";
  return `${fm}${body.trim()}\n`;
}

// ---------- instrucciones (AGENTS.md) ----------

function ruleSection(r: Rule): string {
  return r.body.trim();
}

/** Reglas con globs como punteros: el agente lee el detalle solo cuando aplica. */
export function scopedPointers(rules: Rule[]): string {
  const scoped = rules.filter((r) => !r.root && r.globs?.length);
  if (!scoped.length) return "";
  const lines = scoped.map((r) => {
    const src = `.arnes/rules/${r.id}.md`;
    const desc = r.description ? ` — ${r.description}` : "";
    return `- Al trabajar en \`${r.globs!.join("`, `")}\`: lee \`${src}\`${desc}`;
  });
  return `## Reglas por ruta\n\n${lines.join("\n")}`;
}

/** Contenido de AGENTS.md: idéntico para todos los agentes que lo leen. */
export function agentsMd(h: ResolvedHarness): string {
  const readers = h.targets.filter((t) => AGENTS_MD_READERS.includes(t) || t === "claude");
  const visible = h.rules.filter((r) => !r.targets || r.targets.some((t) => readers.includes(t)));
  const roots = visible.filter((r) => r.root);
  const parts = [
    `<!-- ${GENERATED_NOTICE} -->`,
    ...roots.map(ruleSection),
    scopedPointers(visible),
    renderBrainIndex(h.brain),
  ];
  return parts.filter(Boolean).join("\n\n") + "\n";
}

export function noteRules(h: ResolvedHarness, n: Notes, target: TargetId, nativeScoped: boolean): void {
  for (const r of h.rules) {
    if (r.root) {
      if (!appliesTo(r, target)) n.add("rules", r.id, "lossy", "AGENTS.md es compartido: este agente también la ve");
      else n.add("rules", r.id, "full");
    } else {
      n.add(
        "rules",
        r.id,
        nativeScoped ? "full" : "lossy",
        nativeScoped ? undefined : "sin reglas por ruta nativas: se referencia desde AGENTS.md",
      );
    }
  }
}

// ---------- skills y comandos ----------

/** Copia un skill a `destRoot/<id>/`, limpiando claves propias del arnés. */
export function skillFiles(
  skill: Skill,
  destRoot: string,
  extra: Record<string, unknown> = {},
): GeneratedFile[] {
  return skill.files.map((rel) => {
    const abs = join(skill.dir, rel);
    if (rel === "SKILL.md") {
      const { data, body } = parseFrontmatter(readFileSync(abs, "utf8"));
      const { targets: _t, ...rest } = data;
      return { path: `${destRoot}/${skill.id}/SKILL.md`, content: frontmatter({ ...rest, ...extra }, body) };
    }
    return { path: `${destRoot}/${skill.id}/${rel}`, content: readFileSync(abs) };
  });
}

/** Un comando como skill de invocación manual (estándar que todos entienden). */
export function commandAsSkill(cmd: Command, destRoot: string): GeneratedFile {
  const body = cmd.argumentHint
    ? `${cmd.body}\n\n> Argumentos esperados: ${cmd.argumentHint}`
    : cmd.body;
  return {
    path: `${destRoot}/${cmd.id}/SKILL.md`,
    content: frontmatter(
      { name: cmd.id, description: cmd.description, "disable-model-invocation": true },
      body.replace(/\$ARGUMENTS/g, "los argumentos que indique el usuario"),
    ),
  };
}

export function noteSkills(h: ResolvedHarness, n: Notes, target: TargetId, shared: boolean): void {
  for (const s of h.skills) {
    if (!appliesTo(s, target) && shared) {
      n.add("skills", s.id, "lossy", "carpeta .agents/skills compartida: otros agentes también lo ven");
    } else if (appliesTo(s, target)) {
      n.add("skills", s.id, "full");
    }
  }
}

// ---------- modelos y herramientas ----------

const LITERAL_MODEL_HINT: Record<TargetId, (m: string) => boolean> = {
  claude: (m) => /^(sonnet|opus|haiku|fable|inherit)$/.test(m) || m.startsWith("claude-"),
  codex: (m) => /^(gpt|o\d|codex)/.test(m),
  opencode: (m) => m.includes("/"),
  cursor: (m) => m === "inherit",
  antigravity: (m) => /^(inherit|flash|pro)$/.test(m),
  copilot: () => false,
};

/**
 * Resuelve un modelo: si es un alias de `models:` usa el valor por agente;
 * si es literal, solo se aplica donde parece un nombre válido de ese agente.
 */
export function resolveModel(
  h: ResolvedHarness,
  model: string | undefined,
  target: TargetId,
  n: Notes,
  item: string,
): string | undefined {
  if (!model) return undefined;
  const alias = h.models[model];
  if (alias) {
    const v = alias[target];
    if (!v) n.add("agents", item, "lossy", `alias de modelo "${model}" sin valor para ${target}: hereda el modelo por defecto`);
    return v;
  }
  if (LITERAL_MODEL_HINT[target](model)) return model;
  n.add("agents", item, "lossy", `modelo "${model}" no aplica a ${target}; define un alias en models:`);
  return undefined;
}

export const READ_ONLY_TOOLS = new Set(["read", "search", "web"]);

export function isReadOnly(tools: string[] | undefined): boolean {
  return Boolean(tools?.length) && tools!.every((t) => READ_ONLY_TOOLS.has(t));
}

// ---------- permisos ----------

export interface ParsedPermission {
  tool: string;
  arg?: string;
}

export function parsePermission(p: string): ParsedPermission {
  const m = /^([a-zA-Z_-]+)(?:\((.*)\))?$/.exec(p.trim());
  if (!m) return { tool: p.trim() };
  return { tool: m[1]!.toLowerCase(), arg: m[2] };
}

// ---------- MCP: variables de entorno ----------

/** Canónico: `${VAR}`. Convierte al estilo de cada agente. */
export function envStyle(value: string, style: "claude" | "cursor" | "opencode"): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => {
    if (style === "cursor") return `\${env:${name}}`;
    if (style === "opencode") return `{env:${name}}`;
    return `\${${name}}`;
  });
}

export function mapValues(
  rec: Record<string, string> | undefined,
  f: (v: string) => string,
): Record<string, string> | undefined {
  if (!rec) return undefined;
  return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, f(v)]));
}

export function filterTarget<T extends { targets?: TargetId[] }>(items: T[], t: TargetId): T[] {
  return items.filter((i) => appliesTo(i, t));
}

// ---------- salidas compartidas entre agentes ----------

/** Agentes que leen `.agents/skills/` (estándar abierto). */
export const AGENTS_SKILLS_READERS: TargetId[] = ["codex", "opencode", "cursor", "antigravity", "copilot"];

/**
 * `.agents/skills/`: skills + comandos convertidos a skill manual. Mismo
 * contenido para todos los lectores, así que se filtra por la unión de targets.
 */
export function sharedAgentsSkills(h: ResolvedHarness): GeneratedFile[] {
  const readers = h.targets.filter((t) => AGENTS_SKILLS_READERS.includes(t));
  const visible = <T extends { targets?: TargetId[] }>(x: T) => !x.targets || x.targets.some((t) => readers.includes(t));
  const skillIds = new Set(h.skills.map((s) => s.id));
  return [
    ...h.skills.filter(visible).flatMap((s) => skillFiles(s, ".agents/skills")),
    ...h.commands
      .filter(visible)
      .filter((c) => !skillIds.has(c.id))
      .map((c) => commandAsSkill(c, ".agents/skills")),
  ];
}

export function noteCommandsAsSkills(h: ResolvedHarness, n: Notes, target: TargetId): void {
  const skillIds = new Set(h.skills.map((s) => s.id));
  for (const c of filterTarget(h.commands, target)) {
    if (skillIds.has(c.id)) n.add("commands", c.id, "skipped", "choca con un skill del mismo nombre");
    else n.add("commands", c.id, "lossy", "convertido a skill de invocación manual");
  }
}

/** `.mcp.json` estándar (formato `mcpServers`), leído por Claude Code y Copilot. */
export function sharedMcpJson(h: ResolvedHarness): GeneratedFile | undefined {
  const readers: TargetId[] = h.targets.filter((t) => t === "claude" || t === "copilot");
  const servers = h.mcp.filter((s) => !s.targets || s.targets.some((t) => readers.includes(t)));
  if (!servers.length) return undefined;
  const mcpServers = Object.fromEntries(
    servers.map((s) => [
      s.name,
      s.transport === "http"
        ? { type: "http", url: s.url, headers: mapValues(s.headers, (v) => envStyle(v, "claude")) }
        : {
            type: "stdio",
            command: s.command,
            args: s.args,
            env: mapValues(s.env, (v) => envStyle(v, "claude")),
          },
    ]),
  );
  return { path: ".mcp.json", content: json({ mcpServers }) };
}

export function noteMcp(h: ResolvedHarness, n: Notes, target: TargetId, reason?: string): void {
  for (const s of filterTarget(h.mcp, target)) n.add("mcp", s.name, reason ? "lossy" : "full", reason);
}

export function skipAll(
  n: Notes,
  feature: Feature,
  items: { id?: string; name?: string; event?: string }[],
  reason: string,
): void {
  for (const i of items) n.add(feature, i.id ?? i.name ?? i.event ?? "?", "skipped", reason);
}
