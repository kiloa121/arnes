// La granja vista desde Node: dónde guarda lo suyo (.git/granja), qué ejecuciones y lotes hay,
// y cómo lanzarla. Contrato con granja/ (Rust): run.json, lotes/<seg>/{tarea,ticket,resultado}-N.*

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseToml } from "smol-toml";
import { arnesHome } from "./loader.ts";

export interface GranjaRun {
  id: string;
  task: string;
  branch: string;
  approved: boolean;
  reason: string;
  attempts: number;
  tokens: number;
  costUsd: number;
  /** Quién programó (el agente del primer paso de implementar), para no adivinarlo en las de la CLI. */
  who?: string;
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
    const steps: { tokens?: number; cost_usd?: number | null; kind?: string; who?: string }[] = r.steps ?? [];
    runs.push({
      id: r.id,
      task: r.task,
      branch: r.branch,
      approved: r.approved,
      reason: r.reason,
      attempts: r.attempts,
      tokens: steps.reduce((t, s) => t + (s.tokens ?? 0), 0),
      costUsd: steps.reduce((t, s) => t + (s.cost_usd ?? 0), 0),
      who: steps.find((s) => s.kind === "implement")?.who,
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

/** Carpeta de una ejecución; undefined si el id no es un nombre simple (nada de `..` ni rutas). */
function runDir(repo: string, id: string): string | undefined {
  if (!/^\w[\w.-]*$/.test(id)) return undefined;
  const dir = granjaDir(repo);
  return dir && join(dir, id);
}

export function granjaReport(repo: string, id: string): string | undefined {
  const dir = runDir(repo, id);
  const file = dir && join(dir, "informe.md");
  return file && existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** Un paso de la granja en una ejecución (run.json → steps), para la actividad de la tarea. */
export interface RunStep {
  attempt: number;
  /** setup | implement | checks | qa | review | audit | flow (granja/src/pipeline.rs, `Kind`). */
  kind: string;
  who: string;
  ok: boolean;
  seconds: number;
  tokens: number;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Tope de una captura marcada por el usuario. */
export const MAX_ANNOTATED = 15 * 1024 * 1024;

/** Nombre de la versión marcada por el usuario de una captura (`1-2.png` → `1-2.anotada.png`). */
export const annotatedName = (name: string) => name.replace(/\.png$/, ".anotada.png");

/** Guarda la captura con las marcas del usuario junto a la original (la original no se toca). */
export function saveAnnotated(repo: string, id: string, name: string, png: Buffer): string {
  const dir = runDir(repo, id);
  if (!dir || !existsSync(dir)) throw new Error("esa ejecución no existe");
  if (!/^\d+-\d+\.png$/.test(name) || !existsSync(join(dir, "capturas", name))) throw new Error("esa captura no existe");
  if (png.length > MAX_ANNOTATED) throw new Error("la imagen marcada es demasiado grande");
  if (!png.subarray(0, 8).equals(PNG)) throw new Error("la imagen marcada no es un PNG");
  const file = join(dir, "capturas", annotatedName(name));
  writeFileSync(file, png);
  return file;
}

/** Pasos de una ejecución, en orden. Sin run.json (o ilegible), ninguno. */
export function granjaSteps(repo: string, id: string): RunStep[] {
  const dir = runDir(repo, id);
  const file = dir && join(dir, "run.json");
  if (!file || !existsSync(file)) return [];
  try {
    const steps: Partial<RunStep>[] = JSON.parse(readFileSync(file, "utf8")).steps ?? [];
    return steps.map((s) => ({ attempt: Number(s.attempt) || 1, kind: String(s.kind ?? ""), who: String(s.who ?? ""), ok: Boolean(s.ok), seconds: Number(s.seconds) || 0, tokens: Number(s.tokens) || 0 }));
  } catch (e) {
    console.error(`arnes: run.json ilegible en ${file}: ${(e as Error).message}`);
    return [];
  }
}

/** Un paso del flujo que probó el QA en el navegador (granja/src/flujo.rs, `PasoHecho`). */
export interface FlowStep {
  nota: string;
  hacer: string;
  ok: boolean;
  error?: string;
  /** Nombre de la captura tras el paso (se pide a granjaCapture). */
  captura?: string;
}

/** Evidencia del flujo de un intento: `<intento>-flujo.json`. */
export interface FlowEvidence {
  attempt: number;
  url: string;
  pasos: FlowStep[];
}

/** Lo que probó el QA en cada intento, del primero al último. Un archivo roto no tumba la tarjeta: se salta. */
export function granjaEvidence(repo: string, id: string): FlowEvidence[] {
  const dir = runDir(repo, id);
  if (!dir || !existsSync(dir)) return [];
  const out: FlowEvidence[] = [];
  for (const f of readdirSync(dir)) {
    const m = f.match(/^(\d+)-flujo\.json$/);
    if (!m) continue;
    try {
      const e = JSON.parse(readFileSync(join(dir, f), "utf8"));
      const pasos: FlowStep[] = (e.pasos ?? []).map((p: FlowStep) => ({ ...p, captura: p.captura?.split("/").pop() }));
      out.push({ attempt: Number(m[1]), url: String(e.url ?? ""), pasos });
    } catch (e) {
      console.error(`arnes: evidencia ilegible en ${join(dir, f)}: ${(e as Error).message}`);
    }
  }
  return out.sort((a, b) => a.attempt - b.attempt);
}

/** PNG de una captura del flujo; solo `<intento>-<paso>.png` (o su versión `.anotada.png`) dentro de la ejecución. */
export function granjaCapture(repo: string, id: string, name: string): Buffer | undefined {
  const dir = runDir(repo, id);
  if (!dir || !/^\d+-\d+(\.anotada)?\.png$/.test(name)) return undefined;
  const file = join(dir, "capturas", name);
  return existsSync(file) ? readFileSync(file) : undefined;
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
  /** Rama de la granja de la que partir (corregir una entrega rechazada). */
  desde?: string;
}

/** Busca un ejecutable en el PATH (y en dirs extra) sin lanzar procesos. */
export function findOnPath(name: string, extra: string[] = []): string | undefined {
  const win = process.platform === "win32";
  const exts = win ? [".exe", ".cmd", ".bat"] : [""];
  const dirs = [...(process.env.PATH ?? "").split(win ? ";" : ":").filter(Boolean), ...extra];
  return dirs.flatMap((d) => exts.map((e) => join(d, name + e))).find((p) => existsSync(p));
}

/** Rol de la granja: agente[:modelo]. */
export const ROLE = /^[\w.-]+(:[\w./-]+)?$/;

/** Carpetas de trabajo de la granja: `$GRANJA_HOME/worktrees` o `~/.granja/worktrees` (como granja/src/pipeline.rs). */
export function granjaWorktrees(): string {
  return process.env.GRANJA_HOME ? join(process.env.GRANJA_HOME, "worktrees") : join(homedir(), ".granja", "worktrees");
}

/** Ejecutable de la granja: en el PATH o donde lo deja `cargo install`. */
export function granjaBin(): string | undefined {
  return findOnPath("granja", [join(homedir(), ".cargo", "bin")]);
}

/** IAs que la granja sabe usar (nombre → comando). test/contrato-granja.test.ts lo compara con granja/src/config.rs. */
export const GRANJA_AGENTS: [string, string][] = [["claude", "claude"], ["codex", "codex"], ["opencode", "opencode"], ["cursor", "cursor-agent"], ["copilot", "copilot"]];

/** Las que están instaladas en esta máquina (para el desplegable de la interfaz). */
export function installedAgents(): string[] {
  return GRANJA_AGENTS.filter(([, cmd]) => findOnPath(cmd)).map(([name]) => name);
}

/** Argumentos de `granja paralelo` (sin shell: cada valor va en su propio argumento). */
export function granjaArgs(repo: string, l: GranjaLaunch): string[] {
  const tareas = (Array.isArray(l.tareas) ? l.tareas : []).map((t) => String(t).trim()).filter(Boolean);
  if (!tareas.length) throw new Error("escribe al menos una tarea");
  const args = ["-C", repo, "paralelo", ...tareas];
  for (const [flag, v] of [["--implementa", l.implementa], ["--qa", l.qa], ["--revisa", l.revisa]] as const) {
    if (!v?.trim()) continue;
    if (!ROLE.test(v.trim())) throw new Error(`rol inválido: ${v} (formato agente[:modelo])`);
    args.push(flag, v.trim());
  }
  if (l.sinQa) args.push("--sin-qa");
  if (l.sinRevision) args.push("--sin-revision");
  if (l.intentos) args.push("--intentos", String(Math.max(1, Math.min(10, Math.trunc(l.intentos)))));
  for (const t of l.tickets ?? []) {
    if (!/^[\w-]+$/.test(t)) throw new Error(`ticket inválido: ${t}`);
    args.push("--ticket", t);
  }
  if (l.desde) {
    if (!/^granja\/[\w.-]+$/.test(l.desde)) throw new Error(`rama inválida para corregir: ${l.desde}`);
    args.push("--desde", l.desde);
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

/** Ejecuta un subcomando de la granja y espera (p. ej. `descartar <id>`). Sin granja instalada, no hace nada. */
export function runGranja(repo: string, args: string[]): void {
  const bin = granjaBin();
  if (bin) spawnSync(bin, ["-C", repo, ...args], { stdio: "ignore", windowsHide: true });
}
