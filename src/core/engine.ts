// Orquesta: cargar -> generar con cada adaptador -> planificar -> aplicar.
// Es la API que usan la CLI y, más adelante, la GUI.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "../adapters/index.ts";
import { guardianOpencodePlugin, guardianScript } from "../guardian/generate.ts";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { deepMerge, HarnessError, loadHarness } from "./loader.ts";
import type { ResolvedHarness, TargetId } from "./schema.ts";
import type { FidelityNote, GeneratedFile } from "./types.ts";
import { apply, gitignoreContent, plan, sha256, type ApplyResult, type PlannedChange } from "./writer.ts";

export interface BuildResult {
  harness: ResolvedHarness;
  files: GeneratedFile[];
  notes: FidelityNote[];
}

export function build(root: string, only?: TargetId[]): BuildResult {
  const harness = loadHarness(root);
  const targets = only?.length ? harness.targets.filter((t) => only.includes(t)) : harness.targets;
  const byPath = new Map<string, { file: GeneratedFile; target: TargetId }>();
  const notes: FidelityNote[] = [];

  // Artefactos del sistema (guardián y cerebro): scripts autónomos + hooks canónicos.
  for (const f of systemArtifacts(harness, targets)) byPath.set(f.path, { file: f, target: targets[0]! });

  for (const t of targets) {
    const adapter = ADAPTERS[t];
    const out = adapter.generate(harness);
    notes.push(...out.notes);
    for (const f of out.files) {
      const prev = byPath.get(f.path);
      // Varios agentes pueden compartir archivo (p. ej. AGENTS.md o .agents/skills).
      // Se permite solo si el contenido es idéntico.
      if (prev && sha256(prev.file.content) !== sha256(f.content)) {
        throw new HarnessError(
          `${f.path}: ${prev.target} y ${t} generan contenido distinto para el mismo archivo`,
        );
      }
      byPath.set(f.path, { file: f, target: prev?.target ?? t });
    }
  }

  const files = applyOverrides([...byPath.values()].map((v) => v.file), harness.overrides);
  return { harness, files, notes };
}

export const GUARDIAN_SCRIPT = ".agents/hooks/arnes-guardian.mjs";
export const BRAIN_SCRIPT = ".agents/hooks/arnes-brain.mjs";
const BRAIN_HOOK_SOURCE = new URL("../brain/hook.mjs", import.meta.url);

/** Script del guardián en modo global (relativo a la carpeta de usuario). */
export const GLOBAL_GUARDIAN_SCRIPT = ".arnes/hooks/arnes-guardian.mjs";

export interface SystemOptions {
  /** Modo global: el script vive en ~/.arnes/hooks y se invoca con ruta absoluta. */
  globalRoot?: string;
}

/**
 * Añade al harness los hooks del guardián y del cerebro, y devuelve sus scripts.
 * `{root}` y `{agent}` se sustituyen en cada adaptador (ver shared.hookCommand).
 */
export function systemArtifacts(h: ResolvedHarness, targets: TargetId[], opts: SystemOptions = {}): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const from = { layer: "arnes", file: "(integrado)" };
  const scriptTargets = targets.filter((t) => t !== "opencode");

  if (h.guardian.enabled && targets.length) {
    if (scriptTargets.length) {
      const path = opts.globalRoot ? GLOBAL_GUARDIAN_SCRIPT : GUARDIAN_SCRIPT;
      files.push({ path, content: guardianScript(h.guardian.rules, h.guardian.allow, h.weeds) });
      const command = opts.globalRoot
        ? `node "${opts.globalRoot.replace(/\\/g, "/")}/${path}" {agent}`
        : `node {root}${path} {agent}`;
      // Con malas hierbas, el mismo script revisa también lo que se escribe.
      for (const matcher of h.weeds.length ? ["bash", "mcp", "edit"] : ["bash", "mcp"]) {
        h.hooks.unshift({
          id: `arnes-guardian-${matcher}`,
          event: "pre-tool",
          matcher,
          command,
          timeout: 10,
          description: "Guardián: bloquea operaciones destructivas",
          targets: scriptTargets,
          from,
        });
      }
    }
    if (targets.includes("opencode")) {
      files.push({
        path: ".opencode/plugins/arnes-guardian.js",
        content: guardianOpencodePlugin(h.guardian.rules, h.guardian.allow, h.weeds),
      });
    }
  }

  // Las IAs conocen las malas hierbas de antemano: van en sus instrucciones principales.
  if (h.weeds.length && !h.rules.some((r) => r.id === "arnes-jardin")) {
    const list = h.weeds.map((w) => `- **${w.title}**${w.globs ? ` (${w.globs.join(", ")})` : ""}: ${w.fix}`);
    h.rules.push({
      id: "arnes-jardin",
      root: true,
      description: "Malas hierbas: prácticas prohibidas en este código",
      body:
        "## Jardín: malas prácticas prohibidas\n\n" +
        "No escribas nada de esto: el guardián bloquea la escritura. Si lo ves en código existente, no lo copies; " +
        "corrígelo o avísalo.\n\n" +
        list.join("\n"),
      from,
    });
  }

  if (h.brain.enabled && h.brain.present && !opts.globalRoot) {
    const brainTargets = targets.filter((t) => t === "claude" || t === "codex");
    if (brainTargets.length) {
      files.push({ path: BRAIN_SCRIPT, content: readFileSync(BRAIN_HOOK_SOURCE, "utf8") });
      h.hooks.push({
        id: "arnes-brain-start",
        event: "session-start",
        command: `node {root}${BRAIN_SCRIPT} session-start {agent}`,
        timeout: 10,
        targets: brainTargets,
        from,
      });
      if (h.brain.reminder) {
        h.hooks.push({
          id: "arnes-brain-stop",
          event: "stop",
          command: `node {root}${BRAIN_SCRIPT} stop {agent}`,
          timeout: 60,
          targets: brainTargets,
          from,
        });
      }
    }
  }
  return files;
}

/** Fusiona `overrides:` (por ruta) en los archivos JSON/TOML generados. */
export function applyOverrides(
  files: GeneratedFile[],
  overrides: Record<string, Record<string, unknown>>,
): GeneratedFile[] {
  const out = [...files];
  for (const [path, patch] of Object.entries(overrides)) {
    const isToml = path.endsWith(".toml");
    if (!isToml && !path.endsWith(".json")) {
      throw new HarnessError(`overrides: solo se admiten archivos .json o .toml (${path})`);
    }
    const idx = out.findIndex((f) => f.path === path);
    const prev = idx >= 0 ? out[idx]!.content : undefined;
    const text = typeof prev === "string" ? prev : "";
    const base = text ? (isToml ? parseToml(text) : (JSON.parse(text) as Record<string, unknown>)) : {};
    const merged = deepMerge(base, patch);
    const content = isToml
      ? `# Generado por arnes desde .arnes/ — no editar a mano.\n${stringifyToml(merged)}\n`
      : JSON.stringify(merged, null, 2) + "\n";
    if (idx >= 0) out[idx] = { path, content };
    else out.push({ path, content });
  }
  return out;
}

export interface SyncOutcome extends BuildResult {
  changes: PlannedChange[];
  result?: ApplyResult;
}

export function sync(
  root: string,
  opts: { dryRun?: boolean; force?: boolean; only?: TargetId[] } = {},
): SyncOutcome {
  const b = build(root, opts.only);
  // Con --target parcial no se borran archivos de los otros agentes.
  const changes = plan(root, b.files).filter((c) => !(opts.only?.length && c.action === "delete"));
  if (opts.dryRun) return { ...b, changes };
  const result = apply(root, changes, { force: opts.force });
  if (b.harness.gitignore) {
    const gi = join(root, ".gitignore");
    const existing = existsSync(gi) ? readFileSync(gi, "utf8") : "";
    const next = gitignoreContent(existing, b.files.map((f) => f.path).sort());
    if (next !== existing) writeFileSync(gi, next);
  }
  return { ...b, changes, result };
}
