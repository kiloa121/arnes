// La planta: quién trabaja en qué, en vivo. Lee el log de cada paso de la granja.
// Claude escribe un evento JSON por línea (`--output-format stream-json --verbose`): de ahí salen
// la herramienta en uso, los sub-agentes (tool_use `Agent`/`Task` y sus eventos con
// `parent_tool_use_id`) y las pausas del guardián (tool_result con su mensaje). Copilot y Cursor
// escriben texto: se muestran sus últimas líneas.

import { closeSync, existsSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { installedAgents } from "../core/granja.ts";
import { board } from "../core/tablero.ts";

/** Tipo de trabajo: decide sala, forma y color en la interfaz. */
export type Kind = "dirige" | "programa" | "investiga" | "prueba";
/** "espera": sesión abierta sin actividad reciente (suele estar esperando al usuario). */
export type State = "trabaja" | "pausa" | "espera";

export interface Pause {
  rule: string;
  command: string;
  /** Mensaje completo del guardián (qué, por qué, cómo seguir). */
  text: string;
}

export interface Doing {
  kind: Kind;
  /** Línea corta para el monitor. */
  line: string;
  /** Frase para la tarjeta. */
  doing: string;
}

export interface Worker {
  kind: Kind;
  state: State;
  name: string;
  doing: string;
  lines: string[];
  pause?: Pause;
}

export interface Activity {
  main: Worker;
  subagents: (Worker & { id: string; type: string })[];
  pauses: Pause[];
}

export interface Actor extends Worker {
  id: string;
  /** Agente (claude, copilot…) o "checks"/"preparar" si no es una IA. */
  agent: string;
  task: string;
  /** Tarjeta del tablero (solo lo que lanzó la granja). */
  card?: string;
  /** granja = tarea del tablero; sesion = una IA abierta por el usuario (terminal, editor). */
  origin: "granja" | "sesion";
  step?: string;
  /** Quién lo delegó (id de otro actor). */
  parent?: string;
  pauses: Pause[];
}

export interface Planta {
  queue: { id: string; task: string }[];
  /** Lo que salió de la planta y espera que usted lo revise y lo una. */
  done: { id: string; task: string }[];
  actors: Actor[];
  /** IAs instaladas que no están trabajando. */
  idle: string[];
  /** Sesiones activas en otros proyectos, por carpeta. */
  elsewhere: { cwd: string; agent: string }[];
}

const TEST_RE = /\b(test|tests|check|lint|vitest|jest|pytest|playwright|cypress|tsc|clippy)\b|\b(dotnet|cargo|go|mvn|gradle)\s+(test|build)\b|\bnpm\s+run\s+(test|check|build|lint)\b|\bng\s+(test|build)\b/i;
const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const file = (p: unknown) => basename(String(p ?? "")) || "archivo";

/** Qué tipo de trabajo es una llamada a herramienta. */
export function describeTool(name: string, input: Record<string, unknown> = {}): Doing {
  switch (name) {
    case "Edit":
    case "Write":
    case "MultiEdit":
    case "NotebookEdit":
      return { kind: "programa", line: `✎ ${file(input.file_path ?? input.notebook_path)}`, doing: `escribe ${file(input.file_path ?? input.notebook_path)}` };
    case "Bash":
    case "PowerShell": {
      // El "cd <carpeta> &&" del principio no dice nada de lo que hace.
      const cmd = short((String(input.command ?? "").split("\n")[0] ?? "").trim().replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, ""));
      return TEST_RE.test(cmd)
        ? { kind: "prueba", line: `▶ ${cmd}`, doing: `prueba: ${cmd}` }
        : { kind: "programa", line: `$ ${cmd}`, doing: `ejecuta: ${cmd}` };
    }
    case "Read":
      return { kind: "investiga", line: `◎ ${file(input.file_path)}`, doing: `lee ${file(input.file_path)}` };
    case "Grep":
    case "Glob":
      return { kind: "investiga", line: `⌕ ${short(String(input.pattern ?? ""), 40)}`, doing: `busca ${short(String(input.pattern ?? ""), 40)}` };
    case "WebFetch":
    case "WebSearch": {
      const what = short(String(input.url ?? input.query ?? "la web").replace(/^https?:\/\//, ""), 50);
      return { kind: "investiga", line: `⌕ ${what}`, doing: `consulta ${what}` };
    }
    case "Agent":
    case "Task":
      return { kind: "dirige", line: `→ ${short(String(input.description ?? "sub-agente"), 40)}`, doing: `delega «${short(String(input.description ?? "una parte"), 50)}»` };
    case "TodoWrite":
      return { kind: "dirige", line: "☰ plan", doing: "ordena el plan" };
    default:
      return { kind: "investiga", line: `· ${short(name.replace(/^mcp__/, ""), 40)}`, doing: `usa ${short(name.replace(/^mcp__/, ""), 40)}` };
  }
}

/** Tipo de un sub-agente por su `subagent_type` (si es genérico, por lo que hace). */
function subagentKind(type: string, last?: Doing): Kind {
  if (/explore|research|investig|search|busca/i.test(type)) return "investiga";
  if (/review|revis|qa|test|prueba/i.test(type)) return "prueba";
  if (/plan|architect/i.test(type)) return "dirige";
  return last?.kind ?? "programa";
}

const PAUSE_RE = /(EN PAUSA|BLOQUEADO) por el (guardián|jardín) de arnes \(([^)]+)\)/;

function pauseOf(content: unknown): Pause | undefined {
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => (c && typeof c === "object" && "text" in c ? String(c.text) : "")).join("\n") : "";
  const m = PAUSE_RE.exec(text);
  if (!m) return undefined;
  const command = /Comando: (.*)/.exec(text)?.[1]?.trim() ?? "";
  return { rule: m[3] ?? "", command, text: text.slice(text.indexOf(m[0])).trim() };
}

interface Track {
  last?: Doing;
  lines: string[];
  pause?: Pause;
  /** El último evento de este trabajador fue una pausa (sigue decidiendo qué hacer). */
  paused: boolean;
}

const newTrack = (): Track => ({ lines: [], paused: false });

/** Lee un log de la granja: actividad del agente principal, sub-agentes abiertos y pausas. */
export function activity(log: string): Activity {
  const events: Record<string, unknown>[] = [];
  for (const l of log.split(/\r?\n/)) {
    if (!l.startsWith("{")) continue;
    try {
      events.push(JSON.parse(l));
    } catch {
      // línea cortada (el log se está escribiendo): se ignora
    }
  }
  if (!events.length) {
    // IA de texto: sus últimas líneas.
    const lines = log.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-4).map((l) => short(l, 70));
    return { main: { kind: "programa", state: "trabaja", name: "", doing: lines.at(-1) ?? "arrancando…", lines }, subagents: [], pauses: [] };
  }

  const main = newTrack();
  const subs = new Map<string, Track & { type: string; name: string }>();
  const pauses: Pause[] = [];
  /** tool_use id → id del trabajador que la lanzó ("" = principal). */
  const owner = new Map<string, string>();
  const track = (id: string) => (id ? subs.get(id) : main);

  for (const e of events) {
    const parent = typeof e.parent_tool_use_id === "string" ? e.parent_tool_use_id : "";
    const content = (e.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content as Record<string, unknown>[]) {
      if (b.type === "tool_use") {
        const name = String(b.name ?? "");
        const input = (b.input ?? {}) as Record<string, unknown>;
        const d = describeTool(name, input);
        const t = track(parent);
        if (t) {
          t.last = d;
          t.lines = [...t.lines, d.line].slice(-4);
          t.paused = false;
        }
        owner.set(String(b.id), parent);
        if ((name === "Agent" || name === "Task") && !parent) {
          subs.set(String(b.id), { ...newTrack(), type: String(input.subagent_type ?? "general-purpose"), name: short(String(input.description ?? "sub-agente"), 50) });
        }
      } else if (b.type === "tool_result") {
        const id = String(b.tool_use_id ?? "");
        if (subs.has(id) && !parent) {
          subs.delete(id); // el sub-agente devolvió su resultado
          continue;
        }
        const p = pauseOf(b.content);
        const t = track(owner.get(id) ?? parent);
        if (p) {
          pauses.push(p);
          if (t) {
            t.pause = p;
            t.paused = true;
          }
        }
      }
    }
  }

  const worker = (t: Track, name: string, kind: Kind): Worker => ({
    kind,
    state: t.paused ? "pausa" : "trabaja",
    name,
    doing: t.paused && t.pause ? `el guardián lo paró: ${short(t.pause.command, 50)}` : (t.last?.doing ?? "piensa…"),
    lines: t.lines,
    pause: t.paused ? t.pause : undefined,
  });
  return {
    main: worker(main, "", main.last?.kind ?? "dirige"),
    subagents: [...subs].map(([id, s]) => ({ ...worker(s, s.name, subagentKind(s.type, s.last)), id, type: s.type })),
    pauses,
  };
}

const MAX_LOG = 2 * 1024 * 1024;

/** Lee el log (solo el final si es muy grande). */
function readLog(path: string, max = MAX_LOG): string {
  if (!existsSync(path)) return "";
  const size = statSync(path).size;
  const len = Math.min(size, max);
  const buf = Buffer.alloc(len);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, len, size - len);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8");
}

/** Sala fija según el paso de la granja; en "implementa" la decide lo que esté haciendo. */
function kindOfStep(step: string | undefined, fallback: Kind): Kind {
  if (step === "verifica" || step === "QA" || step === "audita") return "prueba";
  if (step === "revisa") return "dirige";
  if (step === "preparar") return "programa";
  return fallback;
}

export function planta(repo: string): Planta {
  const cards = board(repo);
  const actors: Actor[] = [];
  for (const c of cards.filter((c) => c.column === "enMarcha" || c.column === "qa")) {
    // Pasos de comandos (no de una IA): se muestran con su nombre y el comando que corren.
    const COMMAND_STEPS: Record<string, [string, string]> = { verifica: ["checks", "verifica"], audita: ["auditoría", "audita"], preparar: ["preparar", "prepara"] };
    const cmd = c.step ? COMMAND_STEPS[c.step] : undefined;
    const ai = !cmd;
    const agent = cmd ? cmd[0] : ((c.who ?? "ia").split(":")[0] ?? "ia");
    const a = activity(c.log ? readLog(c.log) : "");
    const id = `a:${c.id}`;
    const main = cmd ? { ...a.main, doing: `${cmd[1]}: ${short(c.who ?? "", 50)}` } : a.main;
    actors.push({ ...main, kind: kindOfStep(c.step, a.main.kind), id, agent, name: agent, task: c.task, card: c.id, origin: "granja", step: c.step, pauses: a.pauses });
    for (const s of ai ? a.subagents : []) {
      actors.push({ ...s, id: `${id}:${s.id}`, agent: `${agent} · ${s.type}`, task: c.task, card: c.id, origin: "granja", step: c.step, parent: id, pauses: s.pause ? [s.pause] : [] });
    }
  }
  const { here, elsewhere } = sessions(repo);
  actors.push(...here);
  const busy = new Set(actors.map((a) => a.agent));
  return {
    queue: cards.filter((c) => c.column === "porHacer").map((c) => ({ id: c.id, task: c.task })),
    done: cards.filter((c) => c.column === "revisar").map((c) => ({ id: c.id, task: c.task })),
    actors,
    idle: installedAgents().filter((n) => !busy.has(n)),
    elsewhere,
  };
}

// ---------- Sesiones de cualquier IA (las anota el hook del guardián) ----------

export interface SessionEvent {
  t: number;
  agent: string;
  session: string;
  cwd: string;
  tool: string;
  input: Record<string, string | undefined>;
  transcript?: string;
  pause?: Pause;
}

export function activityDir(): string {
  return process.env.ARNES_ACTIVIDAD || join(homedir(), ".arnes", ".state", "actividad");
}

/** Activa si hizo algo hace menos de esto; después, "espera"; pasado SESSION_GONE, desaparece. */
const ACTIVE_MS = 45_000;
const SESSION_GONE = 20 * 60_000;

const norm = (p: string) => resolve(p).replace(/\\/g, "/").toLowerCase();
const inside = (dir: string, root: string) => {
  const d = norm(dir), r = norm(root);
  return d === r || d.startsWith(r.endsWith("/") ? r : r + "/");
};

/** Las sesiones de IA abiertas: las de este repo como actores; el resto, solo contadas. */
export function sessions(repo: string, now = Date.now()): { here: Actor[]; elsewhere: { cwd: string; agent: string }[] } {
  const dir = activityDir();
  const here: Actor[] = [];
  const elsewhere: { cwd: string; agent: string }[] = [];
  if (!existsSync(dir)) return { here, elsewhere };
  // Lo que corre la granja ya sale como su tarea: no se duplica.
  const worktrees = norm(process.env.GRANJA_HOME ? join(process.env.GRANJA_HOME, "worktrees") : join(homedir(), ".granja", "worktrees"));
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
    const file = join(dir, f);
    const mtime = statSync(file).mtimeMs;
    if (now - mtime > 24 * 3600_000) {
      rmSync(file, { force: true }); // limpieza: sesiones de ayer
      continue;
    }
    const events = readLog(file, 64 * 1024).split(/\r?\n/).flatMap((l) => {
      try {
        return l.startsWith("{") ? [JSON.parse(l) as SessionEvent] : [];
      } catch {
        return [];
      }
    });
    const last = events.at(-1);
    if (!last) continue;
    // En Claude el transcript dice más (y se actualiza aunque no use herramientas).
    const transcriptAt = last.transcript && existsSync(last.transcript) ? statSync(last.transcript).mtimeMs : 0;
    const at = Math.max(last.t, transcriptAt);
    if (now - at > SESSION_GONE) continue;
    if (!last.cwd || norm(last.cwd).startsWith(worktrees)) continue;
    if (!inside(last.cwd, repo)) {
      elsewhere.push({ cwd: last.cwd, agent: last.agent });
      continue;
    }
    here.push(...sessionActors(events, last, at, now));
  }
  return { here, elsewhere };
}

function sessionActors(events: SessionEvent[], last: SessionEvent, at: number, now: number): Actor[] {
  const id = `s:${last.agent}:${last.session}`;
  const base = { agent: last.agent, name: last.agent, task: "sesión abierta en " + basename(last.cwd), origin: "sesion" as const };
  let main: Worker;
  let subs: Activity["subagents"] = [];
  if (last.transcript && existsSync(last.transcript)) {
    // Solo el final: una sesión larga tiene mucho historial.
    const a = activity(readLog(last.transcript, 256 * 1024).split(/\r?\n/).slice(-300).join("\n"));
    main = a.main;
    subs = a.subagents;
  } else {
    const d = events.slice(-4).map((e) => describeTool(e.tool, e.input as Record<string, unknown>));
    const p = last.pause;
    main = { kind: d.at(-1)?.kind ?? "dirige", state: p ? "pausa" : "trabaja", name: "", doing: p ? `el guardián lo paró: ${short(p.command, 50)}` : (d.at(-1)?.doing ?? "piensa…"), lines: d.map((x) => x.line), pause: p };
  }
  if (main.state !== "pausa" && now - at > ACTIVE_MS) main = { ...main, state: "espera", doing: `${main.doing} · luego quieta` };
  const out: Actor[] = [{ ...main, ...base, id, pauses: main.pause ? [main.pause] : [] }];
  for (const s of subs) out.push({ ...s, ...base, name: s.name, agent: `${last.agent} · ${s.type}`, id: `${id}:${s.id}`, parent: id, pauses: s.pause ? [s.pause] : [] });
  return out;
}
