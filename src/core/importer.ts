// `arnes import`: trae a .arnes/ (o ~/.arnes) la configuración que ya existe en
// cada IA, para que a partir de ahí llegue a todas.
//
// Qué se busca (formatos según docs/INVESTIGACION.md):
//   skills    carpetas con SKILL.md (Agent Skills) — se copian tal cual
//   agentes   .claude/agents/*.md y .cursor/agents/*.md (frontmatter estilo Claude)
//   comandos  .claude/commands/*.md y .cursor/commands/*.md
//   reglas    CLAUDE.md / AGENTS.md / copilot-instructions.md, .cursor/rules/*.mdc,
//             .github/instructions/*.instructions.md
//
// Lo que generó arnes (está en el manifiesto) no se importa, ni el bloque
// gestionado de los Markdown compartidos. Las reglas no se importan por defecto:
// suelen ser de un proyecto concreto y en global aplicarían a todos.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { parseFrontmatterLenient } from "./loader.ts";
import { AgentFrontmatter, SkillFrontmatter, TOOL_IDS, type ResolvedHarness, type ToolId } from "./schema.ts";
import { treeHash } from "./sources.ts";
import { readManifest, withBlock } from "./writer.ts";

export type ImportKind = "skill" | "agent" | "command" | "rule";

export type ImportStatus =
  | "new" //        se importará
  | "exists" //     ya está en la capa destino (con --force se reemplaza)
  | "inherited" //  ya lo aporta un perfil heredado (con --force se sobrescribe en la capa)
  | "generated" //  lo escribió arnes: no se importa
  | "invalid" //    no cumple el formato
  | "optional"; //  regla: solo con --rules o --only

export interface ImportCandidate {
  kind: ImportKind;
  id: string;
  /** IAs donde se encontró (la primera es la copia elegida). */
  origins: string[];
  /** Carpeta (skill) o archivo de origen. */
  source: string;
  status: ImportStatus;
  note?: string;
  /** Contenido convertido al formato de .arnes (agentes, comandos, reglas). */
  content?: string;
  /** Skill con frontmatter YAML laxo: al importarla se reescribe válido. */
  repair?: boolean;
}

interface Location {
  origin: string;
  kind: ImportKind;
  /** Relativa a la raíz de búsqueda. */
  path: string;
  /** Para reglas: el archivo es un único documento de instrucciones. */
  single?: boolean;
}

const USER_LOCATIONS: Location[] = [
  { origin: "claude", kind: "skill", path: ".claude/skills" },
  { origin: "cursor", kind: "skill", path: ".cursor/skills" },
  { origin: "codex/opencode", kind: "skill", path: ".agents/skills" },
  { origin: "copilot", kind: "skill", path: ".copilot/skills" },
  { origin: "opencode", kind: "skill", path: ".config/opencode/skills" },
  { origin: "claude", kind: "agent", path: ".claude/agents" },
  { origin: "cursor", kind: "agent", path: ".cursor/agents" },
  { origin: "claude", kind: "command", path: ".claude/commands" },
  { origin: "cursor", kind: "command", path: ".cursor/commands" },
  { origin: "claude", kind: "rule", path: ".claude/CLAUDE.md", single: true },
  { origin: "codex", kind: "rule", path: ".codex/AGENTS.md", single: true },
  { origin: "opencode", kind: "rule", path: ".config/opencode/AGENTS.md", single: true },
  { origin: "copilot", kind: "rule", path: ".copilot/copilot-instructions.md", single: true },
  { origin: "cursor", kind: "rule", path: ".cursor/rules" },
];

const REPO_LOCATIONS: Location[] = [
  { origin: "claude", kind: "skill", path: ".claude/skills" },
  { origin: "cursor", kind: "skill", path: ".cursor/skills" },
  { origin: "agents", kind: "skill", path: ".agents/skills" },
  { origin: "copilot", kind: "skill", path: ".github/skills" },
  { origin: "opencode", kind: "skill", path: ".opencode/skills" },
  { origin: "claude", kind: "agent", path: ".claude/agents" },
  { origin: "cursor", kind: "agent", path: ".cursor/agents" },
  { origin: "claude", kind: "command", path: ".claude/commands" },
  { origin: "cursor", kind: "command", path: ".cursor/commands" },
  { origin: "agents", kind: "rule", path: "AGENTS.md", single: true },
  { origin: "claude", kind: "rule", path: "CLAUDE.md", single: true },
  { origin: "copilot", kind: "rule", path: ".github/copilot-instructions.md", single: true },
  { origin: "cursor", kind: "rule", path: ".cursor/rules" },
  { origin: "copilot", kind: "rule", path: ".github/instructions" },
];

/** Herramientas de Claude/Cursor -> ids canónicos de arnes. */
const TOOL_MAP: Record<string, ToolId> = {
  read: "read",
  notebookread: "read",
  write: "write",
  edit: "edit",
  multiedit: "edit",
  notebookedit: "edit",
  bash: "bash",
  bashoutput: "bash",
  killshell: "bash",
  powershell: "bash",
  shell: "bash",
  grep: "search",
  glob: "search",
  ls: "search",
  webfetch: "web",
  websearch: "web",
  task: "task",
  agent: "task",
};

export interface DiscoverOptions {
  /** Raíz de búsqueda: el home (global) o el repo. */
  root: string;
  scope: "user" | "repo";
  /** Carpeta del manifiesto del arnés en ese ámbito (para saltar lo generado). */
  stateDir: string;
  /** Capa destino. */
  layerDir: string;
  /** Harness ya resuelto del destino (para detectar lo heredado de perfiles). */
  harness?: ResolvedHarness;
  /** Limitar a estas IAs (claude, cursor…). */
  from?: string[];
}

export function discoverImports(opts: DiscoverOptions): ImportCandidate[] {
  const manifest = readManifest(opts.root, { stateDir: opts.stateDir });
  const generated = new Set([...Object.keys(manifest.files), ...Object.keys(manifest.merged ?? {})]);
  const locations = (opts.scope === "user" ? USER_LOCATIONS : REPO_LOCATIONS).filter(
    (l) => !opts.from?.length || opts.from.some((f) => l.origin.split("/").includes(f)),
  );

  const found: (ImportCandidate & { key: string; mtime: number })[] = [];
  for (const loc of locations) {
    const abs = join(opts.root, loc.path);
    if (!existsSync(abs)) continue;
    for (const c of scanLocation(loc, abs, generated)) found.push(c);
  }

  // Misma pieza en varias IAs: idéntica -> una sola; distinta -> la más reciente, con nota.
  const groups = new Map<string, typeof found>();
  for (const c of found) groups.set(`${c.kind}:${c.id}`, [...(groups.get(`${c.kind}:${c.id}`) ?? []), c]);

  const out: ImportCandidate[] = [];
  for (const list of groups.values()) {
    const live = list.filter((c) => c.status !== "generated");
    if (!live.length) {
      out.push(strip(list[0]!, list));
      continue;
    }
    // Solo se reordena si las copias difieren; si son iguales se respeta el orden de búsqueda.
    if (new Set(live.map((c) => c.key)).size > 1) live.sort((a, b) => b.mtime - a.mtime);
    const pick = live[0]!;
    const differs = live.filter((c) => c.key !== pick.key).map((c) => c.origins[0]);
    const chosen = strip(pick, live);
    if (differs.length && chosen.status !== "invalid") {
      chosen.note = `difiere de la copia en ${differs.join(", ")}: se toma la más reciente (${pick.origins[0]})`;
    }
    out.push(withDestination(chosen, opts));
  }
  const order: ImportKind[] = ["skill", "agent", "command", "rule"];
  return out.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
}

function strip(c: ImportCandidate & { key: string; mtime: number }, all: { origins: string[] }[]): ImportCandidate {
  const { key: _k, mtime: _m, ...rest } = c;
  return { ...rest, origins: [...new Set(all.flatMap((x) => x.origins))] };
}

function withDestination(c: ImportCandidate, opts: DiscoverOptions): ImportCandidate {
  if (c.status !== "new" && c.status !== "optional") return c;
  const dest = destinationPath(opts.layerDir, c);
  if (existsSync(dest)) {
    const same =
      c.kind === "skill" ? treeHash(dest) === treeHash(c.source) : readFileSync(dest, "utf8") === c.content;
    return { ...c, status: same ? "generated" : "exists", note: same ? "ya importada" : "ya existe en la capa destino" };
  }
  const list = c.kind === "skill" ? opts.harness?.skills : c.kind === "agent" ? opts.harness?.agents : c.kind === "command" ? opts.harness?.commands : opts.harness?.rules;
  const inherited = list?.find((x) => x.id === c.id && x.from.layer.startsWith("profile:"));
  if (inherited) return { ...c, status: "inherited", note: `ya la aporta ${inherited.from.layer}` };
  return c;
}

export function destinationPath(layerDir: string, c: Pick<ImportCandidate, "kind" | "id">): string {
  if (c.kind === "skill") return join(layerDir, "skills", c.id);
  return join(layerDir, `${c.kind}s`, `${c.id}.md`);
}

type Found = ImportCandidate & { key: string; mtime: number };

function scanLocation(loc: Location, abs: string, generated: Set<string>): Found[] {
  const rel = (sub: string) => `${loc.path}/${sub}`.replace(/\/$/, "");
  const mtime = (p: string) => statSync(p).mtimeMs;

  if (loc.kind === "skill") {
    const out: Found[] = [];
    for (const name of readdirSync(abs)) {
      const dir = join(abs, name);
      // Solo hijos directos con SKILL.md: así se saltan carpetas gestionadas por
      // otras apps (p. ej. ~/.claude/skills/synced de claude.ai).
      if (!statSync(dir).isDirectory() || !existsSync(join(dir, "SKILL.md"))) continue;
      const base = { kind: "skill" as const, id: name, origins: [loc.origin], source: dir, mtime: mtime(join(dir, "SKILL.md")) };
      if (generated.has(rel(`${name}/SKILL.md`))) {
        out.push({ ...base, key: "", status: "generated" });
        continue;
      }
      const { data, repaired } = parseFrontmatterLenient(readFileSync(join(dir, "SKILL.md"), "utf8"));
      const r = SkillFrontmatter.safeParse(data);
      const error = !r.success
        ? r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        : r.data.name !== name
          ? `name "${r.data.name}" no coincide con la carpeta`
          : undefined;
      const note = error ?? (repaired ? "frontmatter YAML inválido: se reescribe válido al importar" : undefined);
      out.push({
        ...base,
        key: treeHash(dir),
        status: error ? "invalid" : "new",
        ...(note ? { note } : {}),
        ...(repaired && !error ? { repair: true } : {}),
      });
    }
    return out;
  }

  if (loc.single) {
    if (generated.has(loc.path) && !isBlockFile(abs)) return [];
    const text = withBlock(readFileSync(abs, "utf8"), null).trim();
    // CLAUDE.md que solo importa AGENTS.md, o un archivo que solo tenía el bloque de arnes.
    if (!text || /^@AGENTS\.md$/.test(text)) return [];
    const id = `importado-${loc.origin.replace(/\W+/g, "-")}`;
    const content = ruleFile({ description: `Instrucciones importadas de ${loc.origin} (${loc.path})`, root: true }, text);
    return [{ kind: "rule", id, origins: [loc.origin], source: abs, status: "optional", content, key: text, mtime: mtime(abs) }];
  }

  const out: Found[] = [];
  const isRuleDir = loc.kind === "rule";
  for (const name of readdirSync(abs)) {
    const file = join(abs, name);
    if (!statSync(file).isFile()) continue;
    const ext = /\.(mdc|instructions\.md|agent\.md|md)$/.exec(name)?.[0];
    if (!ext) continue;
    const id = slug(name.slice(0, -ext.length));
    const base = { kind: loc.kind, id, origins: [loc.origin], source: file, mtime: mtime(file) };
    if (generated.has(rel(name))) {
      out.push({ ...base, key: "", status: "generated" });
      continue;
    }
    const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    try {
      const content =
        loc.kind === "agent" ? convertAgent(raw, id) : loc.kind === "command" ? convertCommand(raw) : convertRule(raw);
      out.push({ ...base, key: content.text, status: isRuleDir ? "optional" : "new", content: content.text, ...(content.note ? { note: content.note } : {}) });
    } catch (e) {
      out.push({ ...base, key: raw, status: "invalid", note: (e as Error).message });
    }
  }
  return out;
}

function isBlockFile(abs: string): boolean {
  return /<!-- >>> arnes/.test(readFileSync(abs, "utf8"));
}

const slug = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function fm(data: Record<string, unknown>, body: string): string {
  const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ""));
  return `---\n${YAML.stringify(clean, { lineWidth: 0 })}---\n\n${body.trim()}\n`;
}

const ruleFile = (data: Record<string, unknown>, body: string) => fm(data, body);

function convertAgent(raw: string, id: string): { text: string; note?: string } {
  const { data, body } = parseFrontmatterLenient(raw);
  const names = Array.isArray(data.tools)
    ? (data.tools as unknown[]).map(String)
    : typeof data.tools === "string"
      ? data.tools.split(",")
      : [];
  const tools = new Set<ToolId>();
  const unknown: string[] = [];
  for (const n of names.map((x) => x.trim()).filter(Boolean)) {
    const t = n.startsWith("mcp__") ? "mcp" : (TOOL_MAP[n.toLowerCase()] ?? (TOOL_IDS.includes(n as ToolId) ? (n as ToolId) : undefined));
    if (t) tools.add(t);
    else unknown.push(n);
  }
  const out = {
    name: typeof data.name === "string" && data.name !== id ? data.name : undefined,
    description: data.description,
    model: data.model === "inherit" ? undefined : data.model,
    tools: tools.size ? [...tools] : undefined,
  };
  const r = AgentFrontmatter.safeParse(out);
  if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return { text: fm(out, body), ...(unknown.length ? { note: `herramientas sin equivalente: ${unknown.join(", ")}` } : {}) };
}

function convertCommand(raw: string): { text: string; note?: string } {
  const { data, body } = parseFrontmatterLenient(raw);
  const firstLine = body.trim().split("\n")[0]?.replace(/^#+\s*/, "").slice(0, 200);
  const description = typeof data.description === "string" && data.description ? data.description : firstLine;
  if (!description) throw new Error("sin descripción ni contenido");
  return { text: fm({ description, "argument-hint": data["argument-hint"] }, body) };
}

function convertRule(raw: string): { text: string; note?: string } {
  const { data, body } = parseFrontmatterLenient(raw);
  const globsRaw = data.globs ?? data.applyTo;
  const globs = Array.isArray(globsRaw)
    ? globsRaw.map(String)
    : typeof globsRaw === "string"
      ? globsRaw.split(",").map((g) => g.trim()).filter(Boolean)
      : undefined;
  const always = data.alwaysApply === true || (globs ?? []).includes("**") || (globs ?? []).includes("**/*");
  // En Cursor, alwaysApply gana a globs: la regla se carga siempre.
  const root = always || !globs?.length;
  const out = { description: data.description, root, globs: root ? undefined : globs };
  const note = always && globs?.length && !(globs.length === 1 && /^\*\*(\/\*)?$/.test(globs[0]!)) ? "alwaysApply con globs: se importa como regla raíz" : undefined;
  return { text: fm(out, body), ...(note ? { note } : {}) };
}

export interface ImportSelection {
  /** Solo estos ids (incluye reglas). */
  only?: string[];
  skip?: string[];
  /** Incluir las reglas encontradas. */
  rules?: boolean;
  /** Reemplazar lo que ya existe en la capa y sobrescribir lo heredado. */
  force?: boolean;
}

/** Decide qué candidatos se importan con las opciones dadas. */
export function selectImports(cands: ImportCandidate[], sel: ImportSelection): ImportCandidate[] {
  return cands.filter((c) => {
    if (sel.skip?.includes(c.id)) return false;
    if (sel.only?.length && !sel.only.includes(c.id)) return false;
    switch (c.status) {
      case "new":
        return true;
      case "optional":
        return !!sel.rules || !!sel.only?.includes(c.id);
      case "exists":
      case "inherited":
        return !!sel.force;
      default:
        return false;
    }
  });
}

export function applyImports(layerDir: string, items: ImportCandidate[]): string[] {
  const written: string[] = [];
  for (const c of items) {
    const dest = destinationPath(layerDir, c);
    if (c.kind === "skill") {
      cpSync(c.source, dest, {
        recursive: true,
        force: true,
        filter: (src) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(src.slice(c.source.length)),
      });
      if (c.repair) {
        const file = join(dest, "SKILL.md");
        const { data, body } = parseFrontmatterLenient(readFileSync(file, "utf8"));
        writeFileSync(file, fm(data, body));
      }
    } else {
      mkdirSync(join(dest, ".."), { recursive: true });
      writeFileSync(dest, c.content ?? "");
    }
    written.push(dest);
  }
  return written;
}
