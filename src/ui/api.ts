// Datos de la interfaz gráfica: solo lee el engine y los informes de la granja.
// Sin HTTP aquí, para poder probarlo directamente.

import { execFile, execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { estimateTokens } from "../core/budget.ts";
import { sync } from "../core/engine.ts";
import { globalRoot, syncGlobal } from "../core/global.ts";
import type { ResolvedHarness } from "../core/schema.ts";
import type { FidelityNote } from "../core/types.ts";
import { apply as applyChanges, type PlannedChange } from "../core/writer.ts";
import { arnesHome, findRepoRoot, loadHarness } from "../core/loader.ts";
import { gardenAreas, scanWeeds, weedTask, type WeedHit } from "../core/jardin.ts";

export type Scope = "repo" | "global";

export interface Item {
  kind: "rule" | "skill" | "agent";
  id: string;
  description: string;
  layer: string;
  file: string;
  tokens: number;
}

export interface GranjaRun {
  id: string;
  task: string;
  branch: string;
  approved: boolean;
  reason: string;
  attempts: number;
  tokens: number;
  costUsd: number;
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

export function granjaDir(repo: string): string | undefined {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: repo, encoding: "utf8" }).trim();
    return join(resolve(repo, common), "granja");
  } catch {
    return undefined; // no es un repo git
  }
}

export function granjaRuns(repo: string): GranjaRun[] {
  const dir = granjaDir(repo);
  if (!dir || !existsSync(dir)) return [];
  const runs: GranjaRun[] = [];
  for (const id of readdirSync(dir)) {
    const file = join(dir, id, "run.json");
    if (!existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8"));
    const steps: { tokens?: number; cost_usd?: number | null }[] = r.steps ?? [];
    runs.push({
      id: r.id,
      task: r.task,
      branch: r.branch,
      approved: r.approved,
      reason: r.reason,
      attempts: r.attempts,
      tokens: steps.reduce((t, s) => t + (s.tokens ?? 0), 0),
      costUsd: steps.reduce((t, s) => t + (s.cost_usd ?? 0), 0),
    });
  }
  return runs.sort((a, b) => b.id.localeCompare(a.id));
}

export interface LoteTask {
  lote: string;
  task: string;
  /** null mientras corre. */
  approved: boolean | null;
  reason?: string;
  /** Ejecución de la granja que dejó (al terminar). */
  runId?: string;
  /** Ticket del tablero que la lanzó (ticket-N.txt); sin él, vino de la CLI o de una versión vieja. */
  ticket?: string;
  /** Paso en curso mientras corre: preparar | implementa | verifica | QA | revisa. */
  step?: string;
  /** Quién hace el paso (agente o comando) y su log en vivo. */
  who?: string;
  log?: string;
}

/** Tareas de `granja paralelo`: las que aún no dejaron resultado siguen en curso. */
export function granjaLotes(repo: string): LoteTask[] {
  const dir = granjaDir(repo);
  const lotes = dir && join(dir, "lotes");
  if (!lotes || !existsSync(lotes)) return [];
  const out: LoteTask[] = [];
  for (const lote of readdirSync(lotes).sort().reverse().slice(0, 30)) {
    for (const f of readdirSync(join(lotes, lote)).filter((f) => /^tarea-\d+\.txt$/.test(f))) {
      const base = join(lotes, lote, f.replace("tarea-", "resultado-").replace(".txt", ""));
      const r = existsSync(base + ".json") ? JSON.parse(readFileSync(base + ".json", "utf8")) : undefined;
      // .estado: paso, quién y log, una línea cada uno (versiones viejas: solo el paso).
      const [step, who, log] = existsSync(base + ".estado") ? readFileSync(base + ".estado", "utf8").split(/\r?\n/).map((x) => x.trim() || undefined) : [];
      const ticketFile = join(lotes, lote, f.replace("tarea-", "ticket-"));
      const ticket = existsSync(ticketFile) ? readFileSync(ticketFile, "utf8").trim() || undefined : undefined;
      out.push({ lote, task: readFileSync(join(lotes, lote, f), "utf8"), approved: r ? r.approved : null, reason: r?.reason, runId: r?.id ?? undefined, ticket, step, who, log });
    }
  }
  return out;
}

export function granjaReport(repo: string, id: string): string | undefined {
  if (!/^[\w.-]+$/.test(id)) return undefined;
  const dir = granjaDir(repo);
  const file = dir && join(dir, id, "informe.md");
  return file && existsSync(file) ? readFileSync(file, "utf8") : undefined;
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

export interface GranjaLaunch {
  tareas: string[];
  implementa?: string;
  qa?: string;
  revisa?: string;
  sinQa?: boolean;
  sinRevision?: boolean;
  intentos?: number;
  /** Ticket del tablero de cada tarea (mismo orden que `tareas`). */
  tickets?: string[];
}

/** Busca un ejecutable en el PATH (y en dirs extra) sin lanzar procesos. */
function findOnPath(name: string, extra: string[] = []): string | undefined {
  const win = process.platform === "win32";
  const exts = win ? [".exe", ".cmd", ".bat"] : [""];
  const dirs = [...(process.env.PATH ?? "").split(win ? ";" : ":").filter(Boolean), ...extra];
  return dirs.flatMap((d) => exts.map((e) => join(d, name + e))).find((p) => existsSync(p));
}

/** Ejecutable de la granja: en el PATH o donde lo deja `cargo install`. */
export function granjaBin(): string | undefined {
  return findOnPath("granja", [join(homedir(), ".cargo", "bin")]);
}

/** IAs que la granja sabe usar (nombre → comando, como en granja/src/config.rs). */
const GRANJA_AGENTS: [string, string][] = [["claude", "claude"], ["codex", "codex"], ["opencode", "opencode"], ["cursor", "cursor-agent"], ["copilot", "copilot"]];

/** Las que están instaladas en esta máquina (para el desplegable de la interfaz). */
export function installedAgents(): string[] {
  return GRANJA_AGENTS.filter(([, cmd]) => findOnPath(cmd)).map(([name]) => name);
}

/** Argumentos de `granja paralelo` (sin shell: cada valor va en su propio argumento). */
export function granjaArgs(repo: string, l: GranjaLaunch): string[] {
  const tareas = (Array.isArray(l.tareas) ? l.tareas : []).map((t) => String(t).trim()).filter(Boolean);
  if (!tareas.length) throw new Error("escribe al menos una tarea");
  const role = /^[\w.-]+(:[\w./-]+)?$/;
  const args = ["-C", repo, "paralelo", ...tareas];
  for (const [flag, v] of [["--implementa", l.implementa], ["--qa", l.qa], ["--revisa", l.revisa]] as const) {
    if (!v?.trim()) continue;
    if (!role.test(v.trim())) throw new Error(`rol inválido: ${v} (formato agente[:modelo])`);
    args.push(flag, v.trim());
  }
  if (l.sinQa) args.push("--sin-qa");
  if (l.sinRevision) args.push("--sin-revision");
  if (l.intentos) args.push("--intentos", String(Math.max(1, Math.min(10, Math.trunc(l.intentos)))));
  for (const t of l.tickets ?? []) {
    if (!/^[\w-]+$/.test(t)) throw new Error(`ticket inválido: ${t}`);
    args.push("--ticket", t);
  }
  return args;
}

/** Lanza el lote en segundo plano; su avance se ve en `granjaLotes`. Log en .git/granja/ui-<fecha>.log */
export function launchGranja(repo: string, l: GranjaLaunch): { tareas: number; log: string } {
  const bin = granjaBin();
  if (!bin) throw new Error("no encuentro `granja`: instálala con `cargo install --path granja` o con install.ps1");
  const args = granjaArgs(repo, l);
  const dir = granjaDir(repo);
  if (!dir) throw new Error("la granja necesita un repo git");
  mkdirSync(dir, { recursive: true });
  const log = join(dir, `ui-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  const fd = openSync(log, "w");
  spawn(bin, args, { cwd: repo, detached: true, stdio: ["ignore", fd, fd], windowsHide: true }).unref();
  closeSync(fd);
  const firstFlag = args.findIndex((a, i) => i > 2 && a.startsWith("--"));
  return { tareas: (firstFlag === -1 ? args.length : firstFlag) - 3, log };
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

/** Lanza la granja para arrancar una mala hierba de todo el repo (como un lote de una tarea). */
export function arrancar(repo: string, id: string) {
  const h = loadHarness(repo);
  const w = h.weeds.find((x) => x.id === id);
  if (!w) throw new Error(`no existe la mala hierba ${id}`);
  const hits = scanWeeds(repo, [w]);
  if (!hits.length) throw new Error(`${id} no aparece en el repo: nada que arrancar`);
  return launchGranja(repo, { tareas: [weedTask(w, hits)] });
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

/** Roles por defecto de la granja (~/.arnes/granja.toml y luego <repo>/.arnes/granja.toml), para preseleccionarlos. */
export function granjaDefaults(repo: string): { implementa?: string; qa?: string; revisa?: string } {
  const out: { implementa?: string; qa?: string; revisa?: string } = {};
  for (const file of [join(arnesHome(), "granja.toml"), join(repo, ".arnes", "granja.toml")]) {
    if (!existsSync(file)) continue;
    try {
      const roles = (parseToml(readFileSync(file, "utf8")) as { roles?: Record<string, { agent?: string }> }).roles ?? {};
      if (roles.implement?.agent) out.implementa = roles.implement.agent;
      if (roles.qa?.agent) out.qa = roles.qa.agent;
      if (roles.review?.agent) out.revisa = roles.review.agent;
    } catch {
      // Un granja.toml roto lo reporta `granja doctor`; aquí solo no se preselecciona nada.
    }
  }
  return out;
}
