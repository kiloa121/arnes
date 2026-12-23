// Datos de la interfaz gráfica: solo lee el engine y los informes de la granja.
// Sin HTTP aquí, para poder probarlo directamente.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { estimateTokens } from "../core/budget.ts";
import { sync } from "../core/engine.ts";
import { globalRoot, syncGlobal } from "../core/global.ts";
import type { ResolvedHarness } from "../core/schema.ts";
import type { FidelityNote } from "../core/types.ts";
import { apply as applyChanges, type PlannedChange } from "../core/writer.ts";
import { arnesHome, findRepoRoot, loadHarness } from "../core/loader.ts";
import { gardenAreas, scanWeeds, type WeedHit } from "../core/jardin.ts";
import { MOVES } from "../core/tablero.ts";
import { granjaDefaults, granjaLotes, granjaRuns, installedAgents, type GranjaRun, type LoteTask } from "../core/granja.ts";

export type Scope = "repo" | "global";

export interface Item {
  kind: "rule" | "skill" | "agent";
  id: string;
  description: string;
  layer: string;
  file: string;
  tokens: number;
}

export interface Overview {
  scope: Scope;
  root: string;
  layers: string[];
  targets: string[];
  items: Item[];
  mcp: string[];
  permissions: ResolvedHarness["permissions"];
  guardian: { enabled: boolean; rules: number };
  pending: { path: string; action: string; reason?: string }[];
  files: number;
  notes: FidelityNote[];
  brain?: ResolvedHarness["brain"];
  granja: GranjaRun[];
  lotes: LoteTask[];
  /** IAs instaladas que la granja puede usar (desplegable de Tareas). */
  ias: string[];
  /** Arrastres válidos del tablero (origen>destino → acción); la página no los repite. */
  moves: Record<string, string>;
  /** Malas hierbas activas (las IAs las conocen y no pueden escribirlas). */
  weeds: number;
  /** Roles por defecto de la granja (para preseleccionar en Tareas). */
  roles: { implementa?: string; qa?: string; revisa?: string };
}

function plan(scope: Scope, repo: string | undefined, opts: { dryRun: boolean }) {
  if (scope === "global") return syncGlobal(opts);
  if (!repo) throw new Error("no hay repo con .arnes/ en esta carpeta");
  return sync(repo, opts);
}

const visible = (c: PlannedChange) => c.action !== "unchanged";

export function overview(scope: Scope, repo?: string): Overview {
  const out = plan(scope, repo, { dryRun: true });
  const h = out.harness;
  const items: Item[] = [
    ...h.rules.map((r) => ({ kind: "rule" as const, id: r.id, description: r.description ?? "", ...src(r.from), tokens: estimateTokens(r.body) })),
    ...h.skills.map((s) => ({
      kind: "skill" as const,
      id: s.id,
      description: s.description,
      ...src(s.from),
      tokens: estimateTokens(s.description),
    })),
    ...h.agents.map((a) => ({ kind: "agent" as const, id: a.id, description: a.description, ...src(a.from), tokens: estimateTokens(a.body) })),
  ];
  return {
    scope,
    root: scope === "global" ? globalRoot() : h.root,
    layers: h.layers,
    targets: h.targets,
    items,
    mcp: h.mcp.map((m) => m.name),
    permissions: h.permissions,
    guardian: { enabled: h.guardian.enabled, rules: h.guardian.rules.length },
    pending: out.changes.filter(visible).map((c) => ({ path: c.path, action: c.action, reason: c.reason })),
    files: out.files.length,
    notes: out.notes,
    brain: scope === "repo" ? h.brain : undefined,
    granja: scope === "repo" ? granjaRuns(h.root) : [],
    lotes: scope === "repo" ? granjaLotes(h.root) : [],
    ias: scope === "repo" ? installedAgents() : [],
    moves: MOVES,
    weeds: h.weeds.length,
    roles: scope === "repo" ? granjaDefaults(h.root) : {},
  };
}

function src(from: { layer: string; file: string }) {
  return { layer: from.layer, file: from.file };
}

/** Aplica `sync` sin `--force`: lo editado a mano queda intacto y se informa. */
export function apply(scope: Scope, repo?: string) {
  const out = plan(scope, repo, { dryRun: false });
  return {
    written: out.result?.written.length ?? 0,
    deleted: out.result?.deleted.length ?? 0,
    skipped: (out.result?.skipped ?? []).filter((s) => s.action !== "orphan").map((s) => ({ path: s.path, reason: s.reason })),
  };
}

export interface DiffLine {
  /** " " igual, "+" añadido, "-" quitado, "…" líneas iguales omitidas. */
  t: " " | "+" | "-" | "…";
  s: string;
}

const MAX_DIFF_LINES = 3000;

/** Diff por líneas (LCS) con 3 líneas de contexto; los archivos de config son pequeños. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  if (a.length + b.length > MAX_DIFF_LINES) return [{ t: "…", s: `archivo grande (${a.length} → ${b.length} líneas): abre el archivo para compararlo` }];
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const all: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) (all.push({ t: " ", s: a[i]! }), i++, j++);
    else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) all.push({ t: "-", s: a[i++]! });
    else all.push({ t: "+", s: b[j++]! });
  }
  const near = (k: number) => all.slice(Math.max(0, k - 3), k + 4).some((l) => l.t !== " ");
  const out: DiffLine[] = [];
  all.forEach((l, k) => {
    if (l.t !== " " || near(k)) out.push(l);
    else if (out.at(-1)?.t !== "…") out.push({ t: "…", s: "" });
  });
  return out;
}

function findChange(scope: Scope, repo: string | undefined, path: string) {
  const out = plan(scope, repo, { dryRun: true });
  const change = out.changes.find((c) => c.path === path);
  if (!change) throw new Error(`no hay cambios pendientes para ${path}`);
  return { root: scope === "global" ? globalRoot() : out.harness.root, change };
}

const text = (c: string | Uint8Array | undefined) => (c === undefined ? "" : typeof c === "string" ? c : Buffer.from(c).toString("utf8"));

/** Qué cambiaría en un archivo: su contenido actual contra el que generaría arnes. */
export function fileDiff(scope: Scope, repo: string | undefined, path: string) {
  const { root, change } = findChange(scope, repo, path);
  const abs = join(root, path);
  const before = existsSync(abs) ? readFileSync(abs, "utf8") : "";
  const removes = change.action === "delete" || (change.action === "unmerge" && change.content === undefined);
  return { path, action: change.action, reason: change.reason, lines: lineDiff(before, removes ? "" : text(change.content)) };
}

/** Aplica un solo archivo, también si está editado a mano (con copia previa en .state/backups). */
export function applyOne(scope: Scope, repo: string | undefined, path: string) {
  const { root, change } = findChange(scope, repo, path);
  const r = applyChanges(root, [change], { force: true, ...(scope === "global" ? { stateDir: arnesHome() } : {}) });
  const skipped = r.skipped.filter((s) => s.action !== "orphan");
  return {
    written: r.written.length + r.deleted.length,
    backups: r.backups.length,
    skipped: skipped.map((s) => ({ path: s.path, reason: s.reason ?? "no se pudo aplicar (¿JSON ilegible?)" })),
  };
}

/** Malas hierbas del repo con dónde aparecen (búsqueda sin IA). */
export function jardin(repo: string, h = loadHarness(repo), hits: WeedHit[] = scanWeeds(repo, h.weeds)) {
  return h.weeds.map((w) => {
    const mine = hits.filter((x) => x.weed === w.id);
    return { id: w.id, title: w.title, fix: w.fix, globs: w.globs ?? [], layer: w.from.layer, count: mine.length, hits: mine.slice(0, 30) };
  });
}

/** Lo que pinta la vista Jardín: las malas hierbas y el código por zonas, con una sola búsqueda. */
export function jardinView(repo: string) {
  const h = loadHarness(repo);
  const hits = scanWeeds(repo, h.weeds);
  return { weeds: jardin(repo, h, hits), areas: gardenAreas(repo, hits) };
}

/** Diálogo nativo para elegir una carpeta (Windows). `undefined` si se cancela. */
export function pickFolder(): Promise<string | undefined> {
  if (process.platform !== "win32") return Promise.reject(new Error("elegir carpeta solo está disponible en Windows: abre arnes ui dentro del proyecto"));
  const script = [
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }",
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
    "$d.Description = 'Carpeta del proyecto'",
    "if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
  ].join("; ");
  return new Promise((ok, fail) => {
    execFile("powershell", ["-NoProfile", "-STA", "-Command", script], { encoding: "utf8", windowsHide: true }, (err, out) => {
      if (err) return fail(new Error(`no pude abrir el diálogo: ${err.message}`));
      ok(out.trim() || undefined);
    });
  });
}

/** ¿Qué proyecto es esta carpeta? Con `.arnes/` → `repo`; si no, la raíz git (o la carpeta) a preparar. */
export function identify(dir: string): { repo: string } | { needsInit: string } {
  const repo = findRepoRoot(dir);
  if (repo) return { repo };
  try {
    return { needsInit: resolve(execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()) };
  } catch {
    return { needsInit: resolve(dir) };
  }
}

