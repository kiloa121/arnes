// Orquesta: cargar -> generar con cada adaptador -> planificar -> aplicar.
// Es la API que usan la CLI y, más adelante, la GUI.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "../adapters/index.ts";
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
