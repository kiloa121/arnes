// Modo global: compila ~/.arnes/arnes.yaml a la configuración de USUARIO de cada
// IA, para que el comportamiento, el guardián y las skills valgan en cualquier carpeta.
//
// Cada adaptador genera sus archivos como si fuera un repo y aquí se traducen a
// rutas de usuario (relativas a la carpeta personal). Los archivos que ya tienen
// configuración del usuario no se pisan: JSON/TOML se fusionan (mode "merge") y
// el Markdown va dentro de un bloque delimitado (mode "block"). Ver writer.ts.
//
// Rutas de usuario según la documentación oficial:
//   Claude Code  ~/.claude/{CLAUDE.md,settings.json,skills,agents,commands,rules}, MCP en ~/.claude.json
//                https://code.claude.com/docs/en/memory · /settings · /mcp (scope "user")
//   Codex        ~/.codex/{AGENTS.md,config.toml,hooks.json,agents}, skills en ~/.agents/skills
//                https://developers.openai.com/codex/guides/agents-md · /codex/config-reference · /codex/skills
//   OpenCode     ~/.config/opencode/{AGENTS.md,opencode.json,agents,plugins}, skills en ~/.agents/skills
//                https://opencode.ai/docs/rules · /docs/config · /docs/plugins · /docs/skills
//   Cursor       ~/.cursor/{mcp.json,hooks.json,agents,skills}; las reglas de usuario viven en la app
//                https://cursor.com/docs/context/mcp · /docs/agent/hooks · /docs/context/rules
//   Copilot CLI  ~/.copilot/{copilot-instructions.md,mcp-config.json,agents,skills}
//                https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli
//   Antigravity  ~/.gemini/GEMINI.md, ~/.gemini/antigravity/{mcp_config.json,skills} — NO verificado
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { ADAPTERS } from "../adapters/index.ts";
import { applyOverrides, systemArtifacts } from "./engine.ts";
import { arnesHome, HarnessError, loadHarness } from "./loader.ts";
import type { ResolvedHarness, TargetId } from "./schema.ts";
import type { Feature, FidelityNote, GeneratedFile, WriteMode } from "./types.ts";
import { apply, plan, sha256, type ApplyResult, type PlannedChange } from "./writer.ts";

/** Carpeta personal donde se escribe (la que contiene ~/.arnes). */
export function globalRoot(): string {
  return dirname(arnesHome());
}

type Mapped = { path: string; mode?: WriteMode; unverified?: true } | { skip: string } | null;

const own = (path: string): Mapped => ({ path });
const merge = (path: string): Mapped => ({ path, mode: "merge" });
const block = (path: string): Mapped => ({ path, mode: "block" });
const under = (p: string, from: string, to: string): string => to + p.slice(from.length);

/**
 * Ruta de repo -> ruta de usuario, por agente. `null` = se omite sin nota
 * (p. ej. CLAUDE.md, que en global no hace falta); `{skip}` = se omite con nota.
 */
const GLOBAL_PATHS: Record<TargetId, (p: string) => Mapped> = {
  claude: (p) => {
    if (p === "CLAUDE.md") return null; // en global el bloque va directo a ~/.claude/CLAUDE.md
    if (p === "AGENTS.md") return block(".claude/CLAUDE.md");
    if (p === ".mcp.json") return merge(".claude.json");
    if (p === ".claude/settings.json") return merge(p);
    if (p.startsWith(".claude/")) return own(p);
    return { skip: "sin equivalente de usuario" };
  },
  codex: (p) => {
    if (p === "AGENTS.md") return block(".codex/AGENTS.md");
    if (p === ".codex/config.toml" || p === ".codex/hooks.json") return merge(p);
    if (p.startsWith(".codex/") || p.startsWith(".agents/skills/")) return own(p);
    return { skip: "sin equivalente de usuario" };
  },
  opencode: (p) => {
    if (p === "AGENTS.md") return block(".config/opencode/AGENTS.md");
    if (p === "opencode.json") return merge(".config/opencode/opencode.json");
    if (p.startsWith(".opencode/")) return own(under(p, ".opencode/", ".config/opencode/"));
    if (p.startsWith(".agents/skills/")) return own(p);
    return { skip: "sin equivalente de usuario" };
  },
  cursor: (p) => {
    if (p === "AGENTS.md" || p.startsWith(".cursor/rules/")) {
      return { skip: "Cursor guarda las reglas de usuario en su configuración (Settings → Rules), no en archivos" };
    }
    if (p === ".cursor/mcp.json" || p === ".cursor/hooks.json") return merge(p);
    if (p.startsWith(".cursor/")) return own(p);
    if (p.startsWith(".agents/skills/")) return own(under(p, ".agents/skills/", ".cursor/skills/"));
    return { skip: "sin equivalente de usuario" };
  },
  copilot: (p) => {
    if (p === "AGENTS.md") return block(".copilot/copilot-instructions.md");
    if (p === ".mcp.json") return merge(".copilot/mcp-config.json");
    if (p.startsWith(".github/agents/")) return own(under(p, ".github/agents/", ".copilot/agents/"));
    if (p.startsWith(".agents/skills/")) return own(under(p, ".agents/skills/", ".copilot/skills/"));
    if (p.startsWith(".github/hooks/")) {
      return own(under(p, ".github/hooks/", ".copilot/hooks/")); // Orca usa la misma carpeta (orca.json)
    }
    return { skip: "Copilot CLI no tiene instrucciones por ruta a nivel de usuario" };
  },
  antigravity: (p) => {
    if (p === "AGENTS.md") return { path: ".gemini/GEMINI.md", mode: "block", unverified: true };
    if (p === ".agents/mcp_config.json") return { path: ".gemini/antigravity/mcp_config.json", mode: "merge", unverified: true };
    if (p.startsWith(".agents/skills/")) {
      return { path: under(p, ".agents/skills/", ".gemini/antigravity/skills/"), unverified: true };
    }
    return { skip: "ruta global de Antigravity no verificada" };
  },
};

function featureOf(path: string): Feature {
  if (/skills\//.test(path)) return "skills";
  if (/agents\//.test(path)) return "agents";
  if (/hooks/.test(path)) return "hooks";
  if (/mcp/.test(path)) return "mcp";
  if (/settings|config\.toml|opencode\.json/.test(path)) return "permissions";
  return "rules";
}

export interface GlobalBuild {
  root: string;
  harness: ResolvedHarness;
  files: GeneratedFile[];
  notes: FidelityNote[];
}

export function loadGlobalHarness(): ResolvedHarness {
  const layerDir = arnesHome();
  const h = loadHarness(globalRoot(), { layerDir, label: "global" });
  // El cerebro es por proyecto: en global no hay hooks ni skill `cerebro`
  // (cada repo con arnes ya la trae). Las lecciones globales sí van al índice.
  h.skills = h.skills.filter((s) => s.id !== "cerebro");
  return h;
}

export function buildGlobal(only?: TargetId[]): GlobalBuild {
  const root = globalRoot();
  const harness = loadGlobalHarness();
  const targets = only?.length ? harness.targets.filter((t) => only.includes(t)) : harness.targets;
  const byPath = new Map<string, { file: GeneratedFile; target: TargetId }>();
  const notes: FidelityNote[] = [];

  const put = (file: GeneratedFile, target: TargetId) => {
    const prev = byPath.get(file.path);
    if (prev && (sha256(prev.file.content) !== sha256(file.content) || prev.file.mode !== file.mode)) {
      throw new HarnessError(`~/${file.path}: ${prev.target} y ${target} generan contenido distinto`);
    }
    byPath.set(file.path, { file, target: prev?.target ?? target });
  };

  for (const f of systemArtifacts(harness, targets, { globalRoot: root })) {
    const path = f.path.startsWith(".opencode/") ? under(f.path, ".opencode/", ".config/opencode/") : f.path;
    put({ ...f, path }, targets[0]!);
  }

  for (const t of targets) {
    const out = ADAPTERS[t].generate(harness);
    notes.push(...out.notes);
    const skipped = new Map<string, string>();
    for (const f of out.files) {
      const m = GLOBAL_PATHS[t](f.path);
      if (m === null) continue;
      if ("skip" in m) {
        skipped.set(f.path, m.skip);
        continue;
      }
      if (m.unverified) {
        notes.push({ target: t, feature: featureOf(f.path), item: `~/${m.path}`, fidelity: "lossy", reason: "ruta global sin verificar" });
      }
      put({ path: m.path, content: f.content, ...(m.mode ? { mode: m.mode } : {}) }, t);
    }
    for (const [path, reason] of skipped) {
      notes.push({ target: t, feature: featureOf(path), item: `${path} (global)`, fidelity: "skipped", reason });
    }
  }

  // overrides: se aplican sobre las rutas de usuario y conservan el modo del archivo.
  const files = [...byPath.values()].map((v) => v.file);
  const modes = new Map(files.map((f) => [f.path, f.mode]));
  // Un override que crea un archivo nuevo en el home se fusiona (puede ser de otra herramienta).
  const merged = applyOverrides(files, harness.overrides).map((f) => {
    const mode = modes.has(f.path) ? modes.get(f.path) : "merge";
    return mode ? { ...f, mode } : f;
  });
  return { root, harness, files: merged, notes };
}

export interface GlobalSyncOutcome extends GlobalBuild {
  changes: PlannedChange[];
  result?: ApplyResult;
}

export function syncGlobal(opts: { dryRun?: boolean; force?: boolean; only?: TargetId[] } = {}): GlobalSyncOutcome {
  const b = buildGlobal(opts.only);
  const stateDir = arnesHome();
  const changes = plan(b.root, b.files, { stateDir }).filter(
    (c) => !(opts.only?.length && (c.action === "delete" || c.action === "unmerge")),
  );
  if (opts.dryRun) return { ...b, changes };
  return { ...b, changes, result: apply(b.root, changes, { force: opts.force, stateDir }) };
}

/** Quita todo lo que el arnés escribió en la config de usuario (lo del usuario se queda). */
export function removeGlobal(opts: { dryRun?: boolean } = {}): { root: string; changes: PlannedChange[]; result?: ApplyResult } {
  const root = globalRoot();
  const stateDir = arnesHome();
  const changes = plan(root, [], { stateDir });
  if (opts.dryRun) return { root, changes };
  return { root, changes, result: apply(root, changes, { stateDir }) };
}

export interface GlobalHealth {
  /** Archivos de las IAs que no coinciden con ~/.arnes (falta `arnes sync --global`). */
  pending: string[];
  /** Repo git de ~/.arnes, si lo es. */
  git?: {
    /** Cambios sin commitear (se perderían al cambiar de máquina). */
    dirty: string[];
    /** Commits del remoto que aún no tienes (otra máquina subió config). */
    behind: number;
    /** Commits locales sin subir. */
    ahead: number;
    /** true si no se pudo consultar el remoto (sin red o sin upstream). */
    offline: boolean;
  };
}

/** ¿Está la config global al día? Con `fetch` consulta el remoto (necesita red). */
export function globalHealth(opts: { fetch?: boolean } = {}): GlobalHealth {
  const pending = syncGlobal({ dryRun: true })
    .changes.filter((c) => c.action !== "unchanged")
    .map((c) => c.path);
  const home = arnesHome();
  const git = (...args: string[]) => execFileSync("git", ["-C", home, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15000 }).trimEnd();
  try {
    // Solo si ~/.arnes es la raíz de su propio repo (no una carpeta dentro de otro).
    if (git("rev-parse", "--show-prefix") !== "") return { pending };
  } catch {
    return { pending }; // ~/.arnes no es un repo git
  }
  const dirty = git("status", "--porcelain").split("\n").filter(Boolean).map((l) => l.slice(3));
  let offline = false;
  if (opts.fetch) {
    try {
      git("fetch", "--quiet");
    } catch {
      offline = true;
    }
  }
  let behind = 0;
  let ahead = 0;
  try {
    const [b, a] = git("rev-list", "--left-right", "--count", "@{u}...HEAD").split(/\s+/).map(Number);
    behind = b ?? 0;
    ahead = a ?? 0;
  } catch {
    offline = true; // sin upstream
  }
  return { pending, git: { dirty, behind, ahead, offline } };
}
