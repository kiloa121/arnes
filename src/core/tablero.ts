// Tablero de tareas de la interfaz: tickets "por hacer" + lo que la granja tiene en marcha o terminó.
// Los tickets se guardan en .git/granja/tablero.json (local, fuera del repo versionado); el estado
// de cada tarea se deduce de la granja (lotes y ejecuciones), no se duplica.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { annotatedName, granjaDir, granjaLotes, granjaRuns, launchGranja, ROLE, runGranja, type GranjaRun, type LoteTask } from "./granja.ts";
import { addRejectionRule } from "./rechazos.ts";

export const COLUMNS = ["porHacer", "enMarcha", "qa", "revisar", "bloqueada", "hecha"] as const;
export type Column = (typeof COLUMNS)[number];

/** Valida una columna que llega de fuera (la URL de un arrastre). */
export function parseColumn(v: unknown): Column {
  if (!COLUMNS.includes(v as Column)) throw new Error(`columna desconocida: ${String(v).slice(0, 40)}`);
  return v as Column;
}

/** Quién hace cada paso de esta tarea (vacío = lo de granja.toml; "" en qa/revisa = nadie). */
export interface CardRoles {
  implementa?: string;
  qa?: string;
  revisa?: string;
}

const RolesSchema = z.object({ implementa: z.string().optional(), qa: z.string().optional(), revisa: z.string().optional() });

/** Partes que el usuario revisa de una entrega. */
export const REVIEW_PARTS = { funciona: "Funciona (el flujo)", diseno: "Diseño (cómo se ve)", codigo: "Código" } as const;
type ReviewPart = keyof typeof REVIEW_PARTS;

const ReviewSchema = z.object({
  at: z.string(),
  verdict: z.enum(["acepto", "rechazo"]),
  parts: z.array(z.string()).default([]),
  comment: z.string().default(""),
  runId: z.string().optional(),
  global: z.boolean().optional(),
  /** Capturas que el usuario marcó mal, cada una con su motivo (las demás están bien). */
  shots: z.array(z.object({ name: z.string(), nota: z.string(), comment: z.string() })).optional(),
});
export type Review = z.infer<typeof ReviewSchema>;

const StoredCardSchema = z.object({
  id: z.string(),
  task: z.string(),
  created: z.string(),
  roles: RolesSchema.optional(),
  /** Desarrollo al que pertenece (agrupa tareas en la interfaz). */
  dev: z.string().optional(),
  /** Cuándo se lanzó (ISO); sin esto está "por hacer". */
  started: z.string().optional(),
  /** Lote enlazado por texto (tableros anteriores a los tickets por id). */
  lote: z.string().optional(),
  state: z.enum(["hecha", "descartada"]).optional(),
  /** Revisiones del usuario (aceptar o rechazar por partes), en orden. */
  reviews: z.array(ReviewSchema).optional(),
});

const StoreSchema = z.object({
  version: z.literal(1).default(1),
  cards: z.array(StoredCardSchema).default([]),
  /** Ejecuciones sin ticket (lanzadas desde la CLI o el jardín) que el usuario ya cerró. */
  runs: z.record(z.string(), z.enum(["hecha", "descartada"])).default({}),
});

type StoredCard = z.infer<typeof StoredCardSchema>;
type Store = z.infer<typeof StoreSchema>;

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
  /** Desarrollo que la agrupa; sin él (CLI o jardín) va a "Sueltas". */
  dev?: string;
  /** Cuándo se creó y cuándo se lanzó por última vez (ISO); solo los tickets propios. */
  created?: string;
  started?: string;
  reviews?: Review[];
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
  if (!existsSync(file)) return { version: 1, cards: [], runs: {} };
  try {
    return StoreSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    throw new Error(`no puedo leer el tablero (${file}): ${e instanceof Error ? e.message.split("\n")[0] : e}. Corríjalo o bórrelo para empezar de cero.`);
  }
}

/** Escritura atómica: un corte a mitad nunca deja el tablero a medias. */
function save(repo: string, s: Store): void {
  const file = storeFile(repo);
  mkdirSync(join(file, ".."), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...s, version: 1 }, null, 2));
  renameSync(tmp, file);
}

/** Una operación = una lectura y una escritura. Si `fn` lanza, no se guarda nada. */
function update<T>(repo: string, fn: (s: Store) => T): T {
  const store = load(repo);
  const out = fn(store);
  save(repo, store);
  return out;
}

function columnOf(t: LoteTask | undefined): Column {
  if (!t || t.approved === null) return t?.step === "QA" || t?.step === "flujo" ? "qa" : "enMarcha";
  return t.approved ? "revisar" : "bloqueada";
}

function withRun(card: Card, run: GranjaRun | undefined): Card {
  if (!run) return card;
  return { ...card, branch: run.branch, attempts: run.attempts, tokens: run.tokens, costUsd: run.costUsd, reason: card.reason ?? run.reason, who: card.who ?? run.who };
}

/** Lote de un ticket lanzado: por id (ticket-N.txt); en tableros viejos, por el lote guardado o por texto. */
function loteOf(c: StoredCard, lotes: LoteTask[], taken: Set<LoteTask>): LoteTask | undefined {
  return (
    lotes.find((t) => t.ticket === c.id) ??
    (c.lote ? lotes.find((t) => t.lote === c.lote && t.task === c.task) : undefined) ??
    lotes.find((t) => !t.ticket && t.task === c.task && !taken.has(t))
  );
}

/** Todas las tarjetas, ya en su columna. Solo lee: no toca tablero.json. */
export function board(repo: string): Card[] {
  const store = load(repo);
  const lotes = granjaLotes(repo);
  const runs = new Map(granjaRuns(repo).map((r) => [r.id, r]));
  const own = new Set(store.cards.map((c) => c.id));
  const taken = new Set<LoteTask>();

  const cards: Card[] = [];
  for (const c of store.cards) {
    if (c.state === "descartada") continue;
    const t = c.started ? loteOf(c, lotes, taken) : undefined;
    if (t) taken.add(t);
    const column: Column = c.state === "hecha" ? "hecha" : !c.started ? "porHacer" : columnOf(t);
    cards.push(withRun({ id: c.id, task: c.task, dev: c.dev ?? devName(c.task), created: c.created, started: c.started, reviews: c.reviews, column, step: t?.step, reason: t?.reason, runId: t?.runId, roles: c.roles, who: t?.who, log: t?.log }, t?.runId ? runs.get(t.runId) : undefined));
  }

  // Intentos anteriores de un ticket propio no son tarjetas aparte.
  const shown = new Set(cards.map((c) => c.runId).filter(Boolean));
  for (const t of lotes) if (t.ticket && own.has(t.ticket) && t.runId) shown.add(t.runId);

  // Lo que la granja hizo sin ticket (CLI, jardín, lanzamientos antiguos).
  for (const t of lotes) {
    if (taken.has(t) || (t.ticket && own.has(t.ticket)) || (t.runId && (shown.has(t.runId) || store.runs[t.runId]))) continue;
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

/** Nombre de desarrollo por defecto: la primera línea del ticket, recortada. */
function devName(task: string): string {
  const first = task.trim().split(/\r?\n/)[0]!.trim();
  return first.length > 80 ? `${first.slice(0, 79)}…` : first;
}

export function addCard(repo: string, task: string, roles?: CardRoles, dev?: string): Card {
  const text = String(task ?? "").trim();
  if (!text) throw new Error("escriba qué quiere hacer");
  if (text.length > 20000) throw new Error("el ticket es demasiado largo (máx. 20 000 caracteres)");
  const group = String(dev ?? "").replace(/\s+/g, " ").trim();
  if (group.length > 120) throw new Error("el nombre del desarrollo es demasiado largo (máx. 120 caracteres)");
  const card: StoredCard = { id: randomBytes(6).toString("hex"), task: text, created: new Date().toISOString(), roles: cleanRoles(roles), dev: group || devName(text) };
  update(repo, (s) => s.cards.push(card));
  return { id: card.id, task: card.task, dev: card.dev, column: "porHacer", roles: card.roles };
}

function cleanRoles(r: CardRoles | undefined): CardRoles | undefined {
  if (!r) return undefined;
  const ok = (v: unknown) => (typeof v === "string" && (v === "" || ROLE.test(v)) ? v : undefined);
  return { implementa: ok(r.implementa) || undefined, qa: ok(r.qa), revisa: ok(r.revisa) };
}

function findCard(store: Store, id: string): StoredCard {
  const c = store.cards.find((c) => c.id === id);
  if (!c) throw new Error("esa tarea no existe");
  return c;
}

/** Lanza la granja con el ticket y lo marca como lanzado (en el store que se está editando).
 *  `fix`: corrección pedida por el usuario, que parte de la rama ya entregada. */
function launch(repo: string, c: StoredCard, fix?: { task: string; desde: string }, run = launchGranja): void {
  const r = c.roles ?? {};
  run(repo, {
    tareas: [fix?.task ?? c.task],
    tickets: [c.id],
    desde: fix?.desde,
    implementa: r.implementa,
    qa: r.qa || undefined,
    revisa: r.revisa || undefined,
    sinQa: r.qa === "",
    sinRevision: r.revisa === "",
  });
  c.started = new Date().toISOString();
  c.lote = undefined;
  c.state = undefined;
}

/** Lanza (o relanza) un ticket con la granja. */
export function startCard(repo: string, id: string): { started: true } {
  update(repo, (s) => launch(repo, findCard(s, id)));
  return { started: true };
}

/** Borra un ticket que aún no se lanzó. */
export function removeCard(repo: string, id: string): void {
  update(repo, (s) => {
    if (findCard(s, id).started) throw new Error("ya se lanzó: descártela en vez de borrarla");
    s.cards = s.cards.filter((x) => x.id !== id);
  });
}

function runOf(repo: string, id: string): GranjaRun {
  const card = board(repo).find((c) => c.id === id);
  if (!card?.runId) throw new Error("esa tarea aún no tiene resultado de la granja");
  const run = granjaRuns(repo).find((r) => r.id === card.runId);
  if (!run) throw new Error("no encuentro la ejecución de la granja");
  return run;
}

function mark(repo: string, id: string, state: "hecha" | "descartada", runId: string): void {
  update(repo, (s) => {
    const c = s.cards.find((c) => c.id === id);
    if (c) c.state = state;
    else s.runs[runId] = state;
  });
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
  runGranja(repo, ["descartar", run.id]); // ya está unida: se limpia la carpeta de trabajo y la rama
  return { merged: run.branch };
}

export interface ReviewInput {
  verdict: "acepto" | "rechazo";
  parts?: string[];
  comment?: string;
  /** Guardar el motivo como regla para todos los proyectos. */
  global?: boolean;
  /** Capturas marcadas mal: nombre del archivo, el paso que muestra y qué está mal. */
  shots?: { name?: string; nota?: string; comment?: string }[];
}

/** Valida las capturas marcadas mal: cada una necesita un nombre de captura y un motivo. */
function badShots(input: ReviewInput["shots"]): { name: string; nota: string; comment: string }[] {
  if (input !== undefined && !Array.isArray(input)) throw new Error("capturas inválidas");
  const out = (input ?? []).map((x) => ({ name: String(x?.name ?? ""), nota: String(x?.nota ?? "").trim().slice(0, 300), comment: String(x?.comment ?? "").trim() }));
  if (out.length > 50) throw new Error("demasiadas capturas marcadas");
  for (const x of out) {
    if (!/^[\w.-]{1,60}$/.test(x.name)) throw new Error("captura inválida");
    if (x.comment.length < 3) throw new Error(`diga qué está mal en la captura «${x.nota || x.name}»`);
    if (x.comment.length > 2000) throw new Error("el comentario de una captura es demasiado largo (máx. 2000 caracteres)");
  }
  return out;
}

/** Revisión del usuario sobre una entrega terminada. Aceptar la une a su código; rechazar la relanza
 *  sobre la misma rama solo para corregir lo señalado (y, si lo pide, el motivo queda como regla global). */
export function reviewCard(repo: string, id: string, input: ReviewInput, deps: { launch?: typeof launchGranja; rule?: typeof addRejectionRule } = {}): { merged?: string; relaunched?: true; rule?: string } {
  const card = board(repo).find((c) => c.id === id);
  if (!card || card.external) throw new Error("esa tarea no es del tablero");
  if (!card.runId || !card.branch || (card.column !== "revisar" && card.column !== "bloqueada")) throw new Error("solo se revisa una tarea terminada");
  const at = new Date().toISOString();
  const record = (r: Review) => update(repo, (s) => {
    const c = findCard(s, id);
    c.reviews = [...(c.reviews ?? []), r];
    return c;
  });
  if (input?.verdict === "acepto") {
    const out = mergeCard(repo, id);
    record({ at, verdict: "acepto", parts: [], comment: String(input.comment ?? "").trim().slice(0, 4000), runId: card.runId });
    return out;
  }
  if (input?.verdict !== "rechazo") throw new Error("¿acepta o rechaza?");
  const comment = String(input.comment ?? "").trim();
  const shots = badShots(input.shots);
  const parts = [...new Set([...(input.parts ?? []), ...(shots.length ? ["diseno"] : [])])].filter((p): p is ReviewPart => Object.hasOwn(REVIEW_PARTS, p));
  if (!parts.length) throw new Error("marque qué parte está mal");
  if (!shots.length && comment.length < 3) throw new Error("escriba qué está mal y por qué");
  if (comment.length > 4000) throw new Error("el comentario es demasiado largo (máx. 4000 caracteres)");
  const labels = parts.map((p) => REVIEW_PARTS[p]);
  // La ruta de cada captura va en el texto: si la IA necesita verla, la abre (solo las que están mal).
  const shotDir = join(granjaDir(repo) ?? "", card.runId, "capturas");
  const shotLines = shots.map((x) => {
    // Si el usuario rayó la captura, la IA recibe esa (con sus marcas numeradas).
    const marked = join(shotDir, annotatedName(x.name));
    const file = existsSync(marked) ? marked : join(shotDir, x.name);
    return `- ${x.nota ? `«${x.nota}»` : x.name}: ${x.comment}${existsSync(file) ? ` (${file === marked ? "captura con las marcas del usuario" : "captura"}: ${file})` : ""}`;
  });
  const task = `${card.task}

--- Corrección pedida por el usuario ---
La entrega anterior (rama ${card.branch}) ya está en esta carpeta. El usuario la revisó y rechazó: ${labels.join(", ")}.
${comment ? `Lo que dijo: ${comment}\n` : ""}${shots.length ? `Pantallas que están mal (las demás están bien; no las toques):\n${shotLines.join("\n")}\n` : ""}Corrige solo eso; lo demás ya estaba bien, no lo rehagas.`;
  update(repo, (s) => {
    const c = findCard(s, id);
    c.reviews = [...(c.reviews ?? []), { at, verdict: "rechazo", parts, comment, runId: card.runId, global: Boolean(input.global), shots: shots.length ? shots : undefined }];
    launch(repo, c, { task, desde: card.branch! }, deps.launch);
  });
  let rule: string | undefined;
  if (input.global) {
    const add = deps.rule ?? addRejectionRule;
    if (comment) rule = add(comment, labels);
    for (const x of shots) rule = add(`${x.nota ? `En «${x.nota}»: ` : ""}${x.comment}`, [REVIEW_PARTS.diseno]);
  }
  return { relaunched: true, rule };
}

/** Descarta la tarea: se borra su rama de la granja y desaparece del tablero. */
export function discardCard(repo: string, id: string): void {
  const card = board(repo).find((x) => x.id === id);
  update(repo, (s) => {
    const c = s.cards.find((c) => c.id === id);
    if (!c && !card) throw new Error("esa tarea no existe");
    if (card && (card.column === "enMarcha" || card.column === "qa")) throw new Error("está en marcha: espere a que termine");
    if (card?.runId) runGranja(repo, ["descartar", card.runId]);
    if (c) c.state = "descartada";
    else if (card?.runId) s.runs[card.runId] = "descartada";
  });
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

  update(repo, (s) => {
    let own = s.cards.find((c) => c.id === id);
    if (!own) {
      // Tarjeta sin ticket (vino de la CLI): se convierte en ticket propio y la ejecución vieja se oculta.
      own = { id: randomBytes(6).toString("hex"), task: card.task, created: new Date().toISOString() };
      s.cards.push(own);
      if (card.runId) s.runs[card.runId] = "descartada";
    }
    if (action === "cerrar") own.state = "hecha";
    else if (action === "lanzar" || action === "reintentar") launch(repo, own);
    else {
      own.started = undefined;
      own.lote = undefined;
      own.state = undefined;
    }
  });
  return { action };
}
