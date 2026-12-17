// Carga capas (.arnes del repo + perfiles heredados) y las fusiona en un
// ResolvedHarness. Reglas de fusión:
//   - rules/skills/agents/commands: por id; la capa más específica gana.
//   - mcp: por nombre; la capa específica reemplaza el servidor entero; `null` lo quita.
//   - hooks: se acumulan; si tienen `id`, el más específico reemplaza.
//   - permissions: allow/ask/deny se acumulan. `deny` nunca se puede quitar
//     desde una capa hija (seguridad por defecto).
//   - `disable` quita elementos heredados por id.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import type { z } from "zod";
import {
  AgentFrontmatter,
  CommandFrontmatter,
  ConfigSchema,
  RuleFrontmatter,
  WeedFrontmatter,
  SkillFrontmatter,
  TARGET_IDS,
  type Agent,
  type Command,
  type ConfigInput,
  type Hook,
  type McpServer,
  type ResolvedHarness,
  type Rule,
  type Weed,
  type Skill,
} from "./schema.ts";
import { loadBrain } from "./brain.ts";
import { effectiveRules } from "../guardian/rules.ts";

/** Capa integrada que viaja con arnes (skill `cerebro`, etc.). */
export const BUILTIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../builtin");

export const HARNESS_DIR = ".arnes";
export const CONFIG_FILE = "arnes.yaml";

export class HarnessError extends Error {}

/** `~/x` → ruta absoluta en el home, para que la config sirva en cualquier máquina. */
function expandHome(v: string): string {
  return v.startsWith("~/") ? join(homedir(), v.slice(2)) : v;
}

export function arnesHome(): string {
  return process.env.ARNES_HOME ?? join(homedir(), ".arnes");
}

/** Perfiles locales de esta máquina (no versionados). */
export function profilesDir(): string {
  return join(arnesHome(), "profiles");
}

/**
 * Perfiles que viajan con la instalación de arnes (`<repo de arnes>/profiles`).
 * Así tu arnés completo —herramienta + perfiles— vive en un solo repo git.
 */
export function bundledProfilesDir(): string {
  return process.env.ARNES_BUNDLED_PROFILES ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../profiles");
}

/** Busca un perfil: primero el local de la máquina, luego el del repo de arnes. */
export function findProfile(name: string): string | undefined {
  for (const base of [profilesDir(), bundledProfilesDir()]) {
    const dir = join(base, name);
    if (existsSync(dir)) return dir;
  }
  return undefined;
}

export function listProfiles(): { name: string; dir: string; bundled: boolean }[] {
  const out = new Map<string, { name: string; dir: string; bundled: boolean }>();
  for (const [base, bundled] of [
    [bundledProfilesDir(), true],
    [profilesDir(), false],
  ] as const) {
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      if (statSync(join(base, name)).isDirectory()) out.set(name, { name, dir: join(base, name), bundled });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function parseFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const normalized = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized);
  if (!m) return { data: {}, body: normalized.trim() };
  const data = (YAML.parse(m[1] ?? "") ?? {}) as Record<string, unknown>;
  return { data, body: (m[2] ?? "").trim() };
}

/** Lee el frontmatter de un archivo de .arnes/; un YAML inválido da un error legible con su ruta. */
export function readFrontmatter(file: string): { data: Record<string, unknown>; body: string } {
  try {
    return parseFrontmatter(readFileSync(file, "utf8"));
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).split("\n")[0];
    throw new HarnessError(`${file}: YAML inválido en el frontmatter: ${msg}`);
  }
}

/** Frontmatter YAML válido + cuerpo (para reescribir el YAML laxo de otras IAs). */
export function renderFrontmatter(data: Record<string, unknown>, body: string): string {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ""));
  return `---\n${YAML.stringify(clean, { lineWidth: 0 })}---\n\n${body.trim()}\n`;
}

/**
 * Como parseFrontmatter, pero tolera el YAML "laxo" que aceptan Claude Code y
 * Cursor (p. ej. `description: texto con: dos puntos` sin comillas). Si el YAML
 * estricto falla, lee `clave: valor` línea a línea (las líneas sangradas continúan
 * el valor anterior). `repaired` indica que hubo que hacerlo.
 */
export function parseFrontmatterLenient(text: string): { data: Record<string, unknown>; body: string; repaired: boolean } {
  try {
    return { ...parseFrontmatter(text), repaired: false };
  } catch {
    const normalized = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized)!;
    const data: Record<string, unknown> = {};
    let last: string | undefined;
    for (const line of (m[1] ?? "").split("\n")) {
      const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (kv) {
        last = kv[1]!;
        data[last] = unquote(kv[2]!.trim());
      } else if (last && /^\s+\S/.test(line)) {
        const prev = String(data[last] ?? "");
        data[last] = /^[>|][-+]?$/.test(prev) ? line.trim() : `${prev} ${line.trim()}`.trim();
      }
    }
    for (const [k, v] of Object.entries(data)) if (typeof v === "string" && /^[>|][-+]?$/.test(v)) data[k] = "";
    return { data, body: (m[2] ?? "").trim(), repaired: true };
  }
}

const unquote = (s: string): string => s.replace(/^(['"])([\s\S]*)\1$/, "$2");

function validate<T extends z.ZodType>(schema: T, data: unknown, file: string): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `  - ${i.path.join(".") || "(raíz)"}: ${i.message}`);
    throw new HarnessError(`${file}: configuración inválida\n${issues.join("\n")}`);
  }
  return r.data;
}

interface Layer {
  label: string;
  dir: string;
  config: ConfigInput;
  rules: Rule[];
  skills: Skill[];
  agents: Agent[];
  commands: Command[];
  weeds: Weed[];
}

function listMarkdown(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => join(dir, f));
}

function walkFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full, base));
    else out.push(relative(base, full).split(sep).join("/"));
  }
  return out;
}

function loadLayer(dir: string, label: string): Layer {
  const cfgPath = join(dir, CONFIG_FILE);
  const raw = existsSync(cfgPath) ? (YAML.parse(readFileSync(cfgPath, "utf8")) ?? {}) : {};
  const config = validate(ConfigSchema, raw, cfgPath);

  const rules = listMarkdown(join(dir, "rules")).map((file): Rule => {
    const { data, body } = readFrontmatter(file);
    const fm = validate(RuleFrontmatter, data, file);
    return {
      id: basename(file, ".md"),
      description: fm.description,
      root: fm.root ?? !fm.globs,
      globs: fm.globs,
      body,
      targets: fm.targets,
      from: { layer: label, file },
    };
  });

  const agents = listMarkdown(join(dir, "agents")).map((file): Agent => {
    const { data, body } = readFrontmatter(file);
    const fm = validate(AgentFrontmatter, data, file);
    return {
      id: fm.name ?? basename(file, ".md"),
      description: fm.description,
      model: fm.model,
      tools: fm.tools,
      body,
      targets: fm.targets,
      from: { layer: label, file },
    };
  });

  const commands = listMarkdown(join(dir, "commands")).map((file): Command => {
    const { data, body } = readFrontmatter(file);
    const fm = validate(CommandFrontmatter, data, file);
    return {
      id: basename(file, ".md"),
      description: fm.description,
      argumentHint: fm["argument-hint"],
      body,
      targets: fm.targets,
      from: { layer: label, file },
    };
  });

  const weeds = listMarkdown(join(dir, "jardin")).map((file): Weed => {
    const { data, body } = readFrontmatter(file);
    const fm = validate(WeedFrontmatter, data, file);
    return { id: basename(file, ".md"), ...fm, body, from: { layer: label, file } };
  });

  const skillsRoot = join(dir, "skills");
  const skills: Skill[] = [];
  if (existsSync(skillsRoot)) {
    for (const name of readdirSync(skillsRoot).sort()) {
      const skillDir = join(skillsRoot, name);
      const skillFile = join(skillDir, "SKILL.md");
      if (!statSync(skillDir).isDirectory() || !existsSync(skillFile)) continue;
      const { data } = readFrontmatter(skillFile);
      const fm = validate(SkillFrontmatter, data, skillFile);
      if (fm.name !== name) {
        throw new HarnessError(`${skillFile}: name "${fm.name}" debe coincidir con la carpeta "${name}"`);
      }
      skills.push({
        id: name,
        description: fm.description,
        dir: skillDir,
        files: walkFiles(skillDir),
        targets: fm.targets,
        from: { layer: label, file: skillFile },
      });
    }
  }

  return { label, dir, config, rules, skills, agents, commands, weeds };
}

function resolveProfile(ref: string, fromDir: string): { dir: string; label: string } {
  if (ref.startsWith(".") || isAbsolute(ref)) {
    const dir = resolve(fromDir, ref);
    return { dir, label: `profile:${basename(dir)}` };
  }
  return { dir: findProfile(ref) ?? join(profilesDir(), ref), label: `profile:${ref}` };
}

/** Devuelve las capas en orden de aplicación (general -> específica). */
function collectLayers(dir: string, label: string, stack: string[] = []): Layer[] {
  const key = resolve(dir);
  if (stack.includes(key)) {
    throw new HarnessError(`herencia circular de perfiles: ${[...stack, key].join(" -> ")}`);
  }
  if (!existsSync(dir)) throw new HarnessError(`no existe la capa ${label} (${dir})`);
  const layer = loadLayer(dir, label);
  const parents = layer.config.extends.flatMap((ref) => {
    const p = resolveProfile(ref, dir);
    return collectLayers(p.dir, p.label, [...stack, key]);
  });
  // Un perfil heredado por dos caminos se aplica una sola vez (la primera).
  const seen = new Set<string>();
  return [...parents, layer].filter((l) => {
    const k = resolve(l.dir);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function mergeById<T extends { id: string }>(acc: Map<string, T>, items: T[]): void {
  for (const item of items) acc.set(item.id, item);
}

export function findRepoRoot(start: string): string | undefined {
  let dir = resolve(start);
  // ~/.arnes es la config global y los perfiles locales, no un repo: se salta.
  const globals = [resolve(arnesHome()), resolve(homedir(), HARNESS_DIR)];
  for (;;) {
    const candidate = join(dir, HARNESS_DIR);
    if (existsSync(candidate) && !globals.includes(resolve(candidate))) return dir;
    const parent = resolve(dir, "..");
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export interface LoadOptions {
  /** Carpeta de la capa principal. Por defecto `<root>/.arnes` (en modo global, `~/.arnes`). */
  layerDir?: string;
  /** Etiqueta de la capa principal. */
  label?: string;
}

export function loadHarness(root: string, opts: LoadOptions = {}): ResolvedHarness {
  const layerDir = opts.layerDir ?? join(root, HARNESS_DIR);
  // La capa integrada (skill `cerebro`, etc.) va primero: cualquier capa puede sobrescribirla.
  const builtin = existsSync(BUILTIN_DIR) ? [loadLayer(BUILTIN_DIR, "builtin")] : [];
  const layers = [...builtin, ...collectLayers(layerDir, opts.label ?? "repo")];

  const rules = new Map<string, Rule>();
  const skills = new Map<string, Skill>();
  const agents = new Map<string, Agent>();
  const commands = new Map<string, Command>();
  const weeds = new Map<string, Weed>();
  const mcp = new Map<string, McpServer>();
  const hooks: Hook[] = [];
  const allow = new Set<string>();
  const ask = new Set<string>();
  const deny = new Set<string>();
  const models: ResolvedHarness["models"] = {};
  const overrides: ResolvedHarness["overrides"] = {};
  let targets: ResolvedHarness["targets"] | undefined;
  let gitignore: boolean | undefined;
  let brainEnabled = true;
  let brainReminder = true;
  let guardEnabled = true;
  const guardBlock: { id?: string; pattern: string; reason: string }[] = [];
  const guardAllow: string[] = [];
  const guardDisable: string[] = [];

  for (const layer of layers) {
    const c = layer.config;
    const cfgFile = join(layer.dir, CONFIG_FILE);
    const from = { layer: layer.label, file: cfgFile };

    for (const id of c.disable.rules ?? []) rules.delete(id);
    for (const id of c.disable.skills ?? []) skills.delete(id);
    for (const id of c.disable.agents ?? []) agents.delete(id);
    for (const id of c.disable.commands ?? []) commands.delete(id);
    for (const id of c.disable.hooks ?? []) {
      for (let i = hooks.length - 1; i >= 0; i--) if (hooks[i]?.id === id) hooks.splice(i, 1);
    }

    mergeById(rules, layer.rules);
    mergeById(skills, layer.skills);
    mergeById(agents, layer.agents);
    mergeById(commands, layer.commands);
    mergeById(weeds, layer.weeds);

    for (const [name, server] of Object.entries(c.mcp)) {
      if (server === null) {
        mcp.delete(name);
        continue;
      }
      mcp.set(name, {
        name,
        transport: server.transport ?? (server.url ? "http" : "stdio"),
        command: server.command && expandHome(server.command),
        args: server.args?.map(expandHome),
        env: server.env,
        url: server.url,
        headers: server.headers,
        targets: server.targets,
        from,
      });
    }

    for (const h of c.hooks) {
      const hook: Hook = { ...h, from };
      const idx = h.id ? hooks.findIndex((x) => x.id === h.id) : -1;
      if (idx >= 0) hooks[idx] = hook;
      else hooks.push(hook);
    }

    for (const p of c.permissions.allow ?? []) allow.add(p);
    for (const p of c.permissions.ask ?? []) ask.add(p);
    for (const p of c.permissions.deny ?? []) deny.add(p);

    for (const [alias, map] of Object.entries(c.models)) models[alias] = { ...models[alias], ...map };
    for (const [path, o] of Object.entries(c.overrides)) {
      overrides[path] = deepMerge(overrides[path] ?? {}, o);
    }
    if (c.targets) targets = c.targets;
    if (c.gitignore !== undefined) gitignore = c.gitignore;
    if (c.brain.enabled !== undefined) brainEnabled = c.brain.enabled;
    if (c.brain.reminder !== undefined) brainReminder = c.brain.reminder;
    if (c.guardian.enabled !== undefined) guardEnabled = c.guardian.enabled;
    guardBlock.push(...c.guardian.block);
    guardAllow.push(...c.guardian.allow);
    guardDisable.push(...c.guardian.disable);
  }

  if (!brainEnabled) skills.delete("cerebro");

  // Lo prohibido gana sobre lo permitido.
  for (const p of deny) {
    allow.delete(p);
    ask.delete(p);
  }

  return {
    root,
    targets: targets ?? [...TARGET_IDS],
    gitignore: gitignore ?? false,
    models,
    rules: [...rules.values()],
    skills: [...skills.values()],
    agents: [...agents.values()],
    commands: [...commands.values()],
    mcp: [...mcp.values()],
    hooks,
    permissions: { allow: [...allow], ask: [...ask], deny: [...deny] },
    overrides,
    brain: loadBrain(
      root,
      layerDir,
      layers.filter((l) => l.label.startsWith("profile:")).map((l) => ({ dir: l.dir, label: l.label })),
      { enabled: brainEnabled, reminder: brainReminder },
    ),
    guardian: { enabled: guardEnabled, rules: effectiveRules(guardBlock, guardDisable), allow: guardAllow },
    weeds: [...weeds.values()],
    layers: layers.map((l) => l.label),
  };
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    out[k] = isPlainObject(prev) && isPlainObject(v) ? deepMerge(prev, v) : v;
  }
  return out;
}
