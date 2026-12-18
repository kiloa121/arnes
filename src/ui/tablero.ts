// Tablero de tareas de la interfaz: tickets "por hacer" + lo que la granja tiene en marcha o terminó.
// Los tickets se guardan en .git/granja/tablero.json (local, fuera del repo versionado); el estado
// de cada tarea se deduce de la granja (lotes y ejecuciones), no se duplica.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { granjaBin, granjaDir, granjaLotes, granjaRuns, launchGranja, type GranjaRun, type LoteTask } from "./api.ts";

export type Column = "porHacer" | "enMarcha" | "qa" | "revisar" | "bloqueada" | "hecha";

/** Quién hace cada paso de esta tarea (vacío = lo de granja.toml; "" en qa/revisa = nadie). */
export interface CardRoles {
  implementa?: string;
  qa?: string;
  revisa?: string;
}

interface StoredCard {
  id: string;
  task: string;
  created: string;
  roles?: CardRoles;
  /** Cuándo se lanzó (ISO); sin esto está "por hacer". */
  started?: string;
  /** Lote de la granja al que corresponde (se enlaza al aparecer). */
  lote?: string;
  state?: "hecha" | "descartada";
}

interface Store {
  cards: StoredCard[];
  /** Ejecuciones sin ticket (lanzadas desde la CLI o el jardín) que el usuario ya cerró. */
  runs: Record<string, "hecha" | "descartada">;
}

export interface Card {
  id: string;
  task: string;
  column: Column;
  /** Paso en curso si está en marcha. */
  step?: string;
  reason?: string;
  runId?: string;
  branch?: string;
  attempts?: number;
  tokens?: number;
  costUsd?: number;
  roles?: CardRoles;
  /** Tarjeta sin ticket propio (vino de la CLI o del jardín). */
  external?: boolean;
  /** Mientras corre: quién hace el paso y su log en vivo (lo lee la planta). */
  who?: string;
  log?: string;
}

function storeFile(repo: string): string {
  const dir = granjaDir(repo);
  if (!dir) throw new Error("el tablero necesita un repo git");
  return join(dir, "tablero.json");
}

function load(repo: string): Store {
  const file = storeFile(repo);
  if (!existsSync(file)) return { cards: [], runs: {} };
  const s = JSON.parse(readFileSync(file, "utf8")) as Partial<Store>;
  return { cards: s.cards ?? [], runs: s.runs ?? {} };
}

function save(repo: string, s: Store): void {
  const file = storeFile(repo);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(s, null, 2));
}

function columnOf(t: LoteTask | undefined): Column {
  if (!t || t.approved === null) return t?.step === "QA" ? "qa" : "enMarcha";
  return t.approved ? "revisar" : "bloqueada";
}

function withRun(card: Card, run: GranjaRun | undefined): Card {
  if (!run) return card;
  return { ...card, branch: run.branch, attempts: run.attempts, tokens: run.tokens, costUsd: run.costUsd, reason: card.reason ?? run.reason };
}

/** Todas las tarjetas, ya en su columna. Enlaza de paso los tickets lanzados con su lote. */
export function board(repo: string): Card[] {
  const store = load(repo);
  const lotes = granjaLotes(repo);
  const runs = new Map(granjaRuns(repo).map((r) => [r.id, r]));
  const key = (t: LoteTask) => `${t.lote}\n${t.task}`;
  const claimed = new Set(store.cards.filter((c) => c.lote).map((c) => `${c.lote}\n${c.task}`));
  let dirty = false;

  const cards: Card[] = [];
  for (const c of store.cards) {
    if (c.state === "descartada") continue;
    if (c.started && !c.lote) {
      // El lote más reciente con el mismo texto y que no sea de otra tarjeta.
      const t = lotes.find((t) => t.task === c.task && !claimed.has(key(t)));
      if (t) {
        c.lote = t.lote;
        claimed.add(key(t));
        dirty = true;
      }
    }
    const t = c.lote ? lotes.find((t) => t.lote === c.lote && t.task === c.task) : undefined;
    const column: Column = c.state === "hecha" ? "hecha" : !c.started ? "porHacer" : columnOf(t);
    cards.push(withRun({ id: c.id, task: c.task, column, step: t?.step, reason: t?.reason, runId: t?.runId, roles: c.roles, who: t?.who, log: t?.log }, t?.runId ? runs.get(t.runId) : undefined));
  }
  if (dirty) save(repo, store);

  // Lo que la granja hizo sin ticket (CLI, jardín, lanzamientos antiguos).
  const shown = new Set(cards.map((c) => c.runId).filter(Boolean));
  for (const t of lotes) {
    if (claimed.has(key(t)) || (t.runId && (shown.has(t.runId) || store.runs[t.runId]))) continue;
    if (t.runId) shown.add(t.runId);
    const id = t.runId ? `run:${t.runId}` : `lote:${t.lote}:${cards.length}`;
    cards.push(withRun({ id, task: t.task, column: columnOf(t), step: t.step, reason: t.reason, runId: t.runId, external: true, who: t.who, log: t.log }, t.runId ? runs.get(t.runId) : undefined));
  }
  for (const r of runs.values()) {
    if (shown.has(r.id) || store.runs[r.id] === "descartada") continue;
    const column: Column = store.runs[r.id] === "hecha" ? "hecha" : r.approved ? "revisar" : "bloqueada";
    cards.push(withRun({ id: `run:${r.id}`, task: r.task, column, reason: r.reason, runId: r.id, external: true }, r));
  }
  return cards;
}

export function addCard(repo: string, task: string, roles?: CardRoles): Card {
  const text = String(task ?? "").trim();
  if (!text) throw new Error("escriba qué quiere hacer");
  if (text.length > 20000) throw new Error("el ticket es demasiado largo (máx. 20 000 caracteres)");
  const store = load(repo);
  const card: StoredCard = { id: randomBytes(6).toString("hex"), task: text, created: new Date().toISOString(), roles: cleanRoles(roles) };
  store.cards.push(card);
  save(repo, store);
  return { id: card.id, task: card.task, column: "porHacer", roles: card.roles };
}

function cleanRoles(r: CardRoles | undefined): CardRoles | undefined {
  if (!r) return undefined;
  const ok = (v: unknown) => (typeof v === "string" && /^[\w.-]*(:[\w./-]+)?$/.test(v) ? v : undefined);
  return { implementa: ok(r.implementa) || undefined, qa: ok(r.qa), revisa: ok(r.revisa) };
}

function findCard(store: Store, id: string): StoredCard {
  const c = store.cards.find((c) => c.id === id);
  if (!c) throw new Error("esa tarea no existe");
  return c;
}

/** Lanza (o relanza) un ticket con la granja. */
export function startCard(repo: string, id: string): { started: true } {
  const store = load(repo);
  const c = findCard(store, id);
  const r = c.roles ?? {};
  launchGranja(repo, {
    tareas: [c.task],
    implementa: r.implementa,
    qa: r.qa || undefined,
    revisa: r.revisa || undefined,
    sinQa: r.qa === "",
    sinRevision: r.revisa === "",
  });
  c.started = new Date().toISOString();
  c.lote = undefined;
  c.state = undefined;
  save(repo, store);
  return { started: true };
}

/** Borra un ticket que aún no se lanzó. */
export function removeCard(repo: string, id: string): void {
  const store = load(repo);
  const c = findCard(store, id);
  if (c.started) throw new Error("ya se lanzó: descártela en vez de borrarla");
  store.cards = store.cards.filter((x) => x.id !== id);
  save(repo, store);
}

function runOf(repo: string, id: string): GranjaRun {
  const card = board(repo).find((c) => c.id === id);
  if (!card?.runId) throw new Error("esa tarea aún no tiene resultado de la granja");
  const run = granjaRuns(repo).find((r) => r.id === card.runId);
  if (!run) throw new Error("no encuentro la ejecución de la granja");
  return run;
}

function mark(repo: string, id: string, state: "hecha" | "descartada", runId: string): void {
  const store = load(repo);
  const c = store.cards.find((c) => c.id === id);
  if (c) c.state = state;
  else store.runs[runId] = state;
  save(repo, store);
}

function granja(repo: string, args: string[]): void {
  const bin = granjaBin();
  if (bin) spawnSync(bin, ["-C", repo, ...args], { stdio: "ignore", windowsHide: true });
}

/** Une la rama de la tarea a la rama actual del usuario (merge sin fast-forward). */
export function mergeCard(repo: string, id: string): { merged: string } {
  const run = runOf(repo, id);
  if (!run.approved) throw new Error("solo se unen tareas aprobadas");
  try {
    execFileSync("git", ["merge", "--no-ff", "--no-edit", run.branch], { cwd: repo, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  } catch (e) {
    spawnSync("git", ["merge", "--abort"], { cwd: repo, stdio: "ignore" });
    const msg = (e as { stderr?: string; stdout?: string }).stderr || (e as { stdout?: string }).stdout || String(e);
    throw new Error(`no se pudo unir (no se cambió nada): ${msg.trim().split("\n").slice(0, 3).join(" ")}`);
  }
  mark(repo, id, "hecha", run.id);
  granja(repo, ["descartar", run.id]); // ya está unida: se limpia la carpeta de trabajo y la rama
  return { merged: run.branch };
}

/** Descarta la tarea: se borra su rama de la granja y desaparece del tablero. */
export function discardCard(repo: string, id: string): void {
  const store = load(repo);
  const c = store.cards.find((c) => c.id === id);
  const card = board(repo).find((x) => x.id === id);
  if (!c && !card) throw new Error("esa tarea no existe");
  if (card && (card.column === "enMarcha" || card.column === "qa")) throw new Error("está en marcha: espere a que termine");
  if (card?.runId) granja(repo, ["descartar", card.runId]);
  if (c) c.state = "descartada";
  else if (card?.runId) store.runs[card.runId] = "descartada";
  save(repo, store);
}

/** Qué hace cada arrastre entre columnas (como en un tablero de DevOps, pero con efecto real). */
export const MOVES: Record<string, string> = {
  "porHacer>enMarcha": "lanzar",
  "bloqueada>enMarcha": "reintentar",
  "bloqueada>porHacer": "devolver",
  "hecha>porHacer": "devolver",
  "revisar>porHacer": "devolver",
  "revisar>hecha": "unir",
  "bloqueada>hecha": "cerrar",
};

/** Mueve una tarjeta de columna. Lo que está trabajando no se mueve: lo mueve la granja. */
export function moveCard(repo: string, id: string, to: Column): { action: string; merged?: string } {
  const card = board(repo).find((c) => c.id === id);
  if (!card) throw new Error("esa tarea no existe");
  if (card.column === "enMarcha" || card.column === "qa") throw new Error("está trabajando: la granja la moverá sola");
  const action = MOVES[`${card.column}>${to}`];
  if (!action) throw new Error("ese movimiento no tiene sentido para esta tarea");
  if (action === "unir") return { action, ...mergeCard(repo, id) };

  const store = load(repo);
  let own = store.cards.find((c) => c.id === id);
  if (!own) {
    // Tarjeta sin ticket (vino de la CLI): se convierte en ticket propio y la ejecución vieja se oculta.
    own = { id: randomBytes(6).toString("hex"), task: card.task, created: new Date().toISOString() };
    store.cards.push(own);
    if (card.runId) store.runs[card.runId] = "descartada";
  }
  if (action === "cerrar") own.state = "hecha";
  else {
    own.started = undefined;
    own.lote = undefined;
    own.state = undefined;
  }
  save(repo, store);
  if (action === "lanzar" || action === "reintentar") startCard(repo, own.id);
  return { action };
}
