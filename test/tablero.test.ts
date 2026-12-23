import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addCard, board, discardCard, mergeCard, moveCard, removeCard, reviewCard } from "../src/core/tablero.ts";
import { addRejectionRule } from "../src/core/rechazos.ts";
import type { GranjaLaunch } from "../src/core/granja.ts";
import { fixture } from "./helpers.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function repo(): string {
  const root = fixture({ "README.md": "hola\n" });
  git(root, "init", "-q", "-b", "main");
  // El merge crea un commit: el repo necesita identidad propia (en CI no hay una global).
  git(root, "config", "user.email", "t@t");
  git(root, "config", "user.name", "t");
  git(root, "add", ".");
  git(root, "commit", "-qm", "init");
  return root;
}

test("tablero: el ticket avanza de columna según lo que deja la granja, y se une al código", () => {
  const root = repo();
  const card = addCard(root, "  Crear saludo.txt  ", { implementa: "claude", qa: "copilot" });
  assert.deepEqual(board(root).map((c) => [c.task, c.column]), [["Crear saludo.txt", "porHacer"]]);
  assert.throws(() => addCard(root, "   "), /escriba/);

  // Lanzado (sin ejecutar la granja de verdad): la granja crea su lote y va escribiendo el paso.
  const store = join(root, ".git/granja/tablero.json");
  const s = JSON.parse(readFileSync(store, "utf8"));
  s.cards[0].started = new Date().toISOString();
  writeFileSync(store, JSON.stringify(s));
  const lote = join(root, ".git/granja/lotes/1700000000");
  mkdirSync(lote, { recursive: true });
  writeFileSync(join(lote, "tarea-1.txt"), "Crear saludo.txt");
  writeFileSync(join(lote, "resultado-1.estado"), "implementa");
  assert.deepEqual(board(root).map((c) => [c.column, c.step]), [["enMarcha", "implementa"]]);
  writeFileSync(join(lote, "resultado-1.estado"), "QA");
  assert.equal(board(root)[0]!.column, "qa");
  assert.throws(() => discardCard(root, card.id), /en marcha/);

  // Terminó aprobada: deja una rama con el cambio.
  git(root, "checkout", "-qb", "granja/r1");
  writeFileSync(join(root, "saludo.txt"), "hola\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "granja: saludo");
  git(root, "checkout", "-q", "main");
  mkdirSync(join(root, ".git/granja/r1"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r1/run.json"), JSON.stringify({ id: "r1", task: "Crear saludo.txt", branch: "granja/r1", approved: true, reason: "", attempts: 1, steps: [{ tokens: 1200 }] }));
  writeFileSync(join(lote, "resultado-1.json"), JSON.stringify({ id: "r1", approved: true, reason: "" }));
  const ready = board(root);
  assert.deepEqual(ready.map((c) => [c.id, c.column, c.branch, c.tokens]), [[card.id, "revisar", "granja/r1", 1200]], "sin tarjeta duplicada por la ejecución");

  mergeCard(root, card.id);
  assert.equal(readFileSync(join(root, "saludo.txt"), "utf8").trim(), "hola", "el cambio está en la rama del usuario");
  assert.equal(board(root)[0]!.column, "hecha");
});

test("tablero: borrar solo lo no lanzado; lo de la CLI aparece y se puede descartar", () => {
  const root = repo();
  const a = addCard(root, "idea suelta");
  removeCard(root, a.id);
  assert.equal(board(root).length, 0);

  mkdirSync(join(root, ".git/granja/r9"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r9/run.json"), JSON.stringify({ id: "r9", task: "desde la CLI", branch: "granja/r9", approved: false, reason: "tests rojos", attempts: 3, steps: [] }));
  const ext = board(root);
  assert.deepEqual(ext.map((c) => [c.id, c.column, c.reason, c.external]), [["run:r9", "bloqueada", "tests rojos", true]]);
  discardCard(root, "run:r9");
  assert.equal(board(root).length, 0);
});

test("tablero: mover entre columnas como en DevOps (con efecto real y reglas)", () => {
  const root = repo();
  // Una bloqueada que vino de la CLI: se puede devolver a Por hacer (pasa a ser ticket propio) o cerrar.
  mkdirSync(join(root, ".git/granja/r5"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r5/run.json"), JSON.stringify({ id: "r5", task: "arreglar login", branch: "granja/r5", approved: false, reason: "tests rojos", attempts: 3, steps: [] }));
  assert.equal(board(root)[0]!.column, "bloqueada");
  assert.throws(() => moveCard(root, "run:r5", "revisar"), /no tiene sentido/);
  assert.deepEqual(moveCard(root, "run:r5", "porHacer"), { action: "devolver" });
  const [back] = board(root);
  assert.deepEqual([back!.task, back!.column, back!.external], ["arreglar login", "porHacer", undefined], "un solo ticket, sin duplicado");

  // Por hacer → Hecha no existe; cerrar solo desde Bloqueada.
  assert.throws(() => moveCard(root, back!.id, "hecha"), /no tiene sentido/);
  mkdirSync(join(root, ".git/granja/r6"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r6/run.json"), JSON.stringify({ id: "r6", task: "otra", branch: "granja/r6", approved: false, reason: "x", attempts: 1, steps: [] }));
  assert.deepEqual(moveCard(root, "run:r6", "hecha"), { action: "cerrar" });
  assert.deepEqual(board(root).map((c) => [c.task, c.column]).sort(), [["arreglar login", "porHacer"], ["otra", "hecha"]]);
});

/** Marca tickets como lanzados sin ejecutar la granja (como haría startCard). */
function markStarted(root: string): void {
  const store = join(root, ".git/granja/tablero.json");
  const s = JSON.parse(readFileSync(store, "utf8"));
  for (const c of s.cards) c.started = new Date().toISOString();
  writeFileSync(store, JSON.stringify(s));
}

test("tablero: dos tickets con el mismo texto no se cruzan (se enlazan por id)", () => {
  const root = repo();
  const a = addCard(root, "Arreglar login");
  const b = addCard(root, "Arreglar login");
  markStarted(root);
  const lote = join(root, ".git/granja/lotes/1700000001");
  mkdirSync(lote, { recursive: true });
  // La granja recibió primero b y luego a.
  for (const [n, id, approved] of [[1, b.id, true], [2, a.id, false]] as const) {
    writeFileSync(join(lote, `tarea-${n}.txt`), "Arreglar login");
    writeFileSync(join(lote, `ticket-${n}.txt`), id);
    writeFileSync(join(lote, `resultado-${n}.json`), JSON.stringify({ id: `run${n}`, approved, reason: "x" }));
  }
  const cols = new Map(board(root).filter((c) => !c.external).map((c) => [c.id, c.column]));
  assert.equal(cols.get(b.id), "revisar");
  assert.equal(cols.get(a.id), "bloqueada");
});

test("tablero: leer no escribe, y se guarda con versión", () => {
  const root = repo();
  addCard(root, "Algo");
  const file = join(root, ".git/granja/tablero.json");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).version, 1);
  const before = readFileSync(file, "utf8");
  board(root);
  assert.equal(readFileSync(file, "utf8"), before, "board() no debe tocar el archivo");
});

test("tablero: un tablero.json roto da un error claro y no se pisa", () => {
  const root = repo();
  const file = join(root, ".git/granja/tablero.json");
  mkdirSync(join(root, ".git/granja"), { recursive: true });
  writeFileSync(file, "{roto");
  assert.throws(() => board(root), /tablero\.json/);
  assert.throws(() => addCard(root, "x"), /tablero\.json/);
  assert.equal(readFileSync(file, "utf8"), "{roto", "no se sobrescribe lo que no se pudo leer");
});

test("tablero: cada tarea pertenece a un desarrollo; sin nombre, el de su primera línea", () => {
  const root = repo();
  addCard(root, "Botón de login\ncon Microsoft", undefined, "  Login   con Microsoft ");
  addCard(root, "Guardar sesión", undefined, "Login con Microsoft");
  addCard(root, "Exportar a Excel\ncon filtros");
  assert.deepEqual(board(root).map((c) => [c.task.split("\n")[0], c.dev]), [
    ["Botón de login", "Login con Microsoft"],
    ["Guardar sesión", "Login con Microsoft"],
    ["Exportar a Excel", "Exportar a Excel"],
  ]);
  assert.throws(() => addCard(root, "x", undefined, "a".repeat(121)), /desarrollo/);
});

/** Un ticket propio que la granja terminó y aprobó en la rama granja/<run>. */
function delivered(root: string, run: string): string {
  const card = addCard(root, "Botón de exportar\nEn la lista de inspecciones");
  markStarted(root);
  git(root, "checkout", "-qb", `granja/${run}`);
  writeFileSync(join(root, "boton.txt"), "v1\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "granja: botón");
  git(root, "checkout", "-q", "main");
  mkdirSync(join(root, `.git/granja/${run}`), { recursive: true });
  writeFileSync(join(root, `.git/granja/${run}/run.json`), JSON.stringify({ id: run, task: "x", branch: `granja/${run}`, approved: true, reason: "", attempts: 1, steps: [] }));
  const lote = join(root, ".git/granja/lotes/1700000001");
  mkdirSync(lote, { recursive: true });
  writeFileSync(join(lote, "tarea-1.txt"), "Botón de exportar");
  writeFileSync(join(lote, "ticket-1.txt"), card.id);
  writeFileSync(join(lote, "resultado-1.json"), JSON.stringify({ id: run, approved: true, reason: "" }));
  return card.id;
}

test("revisión: rechazar por partes relanza sobre la misma rama con el comentario; aceptar la une", () => {
  const root = repo();
  const id = delivered(root, "r9");
  const launched: GranjaLaunch[] = [];
  const rules: string[] = [];
  const deps = { launch: (_r: string, l: GranjaLaunch) => (launched.push(l), { tareas: 1, log: "" }), rule: (c: string, p: string[]) => (rules.push(`${p.join("+")}: ${c}`), "rechazos.md") };

  assert.throws(() => reviewCard(root, id, { verdict: "rechazo", parts: [], comment: "feo" }, deps), /qué parte/);
  assert.throws(() => reviewCard(root, id, { verdict: "rechazo", parts: ["diseno"], comment: " " }, deps), /qué está mal/);
  assert.throws(() => reviewCard(root, id, { verdict: "rechazo", parts: ["inventada"], comment: "x x x" }, deps), /qué parte/);
  assert.equal(launched.length, 0, "un rechazo inválido no relanza nada");

  const r = reviewCard(root, id, { verdict: "rechazo", parts: ["diseno", "diseno"], comment: "El botón queda pegado al borde", global: true }, deps);
  assert.deepEqual(r, { relaunched: true, rule: "rechazos.md" });
  assert.equal(launched[0]!.desde, "granja/r9", "corrige sobre lo entregado, no desde cero");
  assert.deepEqual(launched[0]!.tickets, [id]);
  assert.match(launched[0]!.tareas[0]!, /^Botón de exportar\nEn la lista de inspecciones\n\n--- Corrección pedida por el usuario ---[\s\S]*Diseño \(cómo se ve\)[\s\S]*El botón queda pegado al borde[\s\S]*Corrige solo eso/);
  assert.deepEqual(rules, ["Diseño (cómo se ve): El botón queda pegado al borde"]);
  const [card] = board(root);
  assert.deepEqual(card!.reviews!.map((x) => [x.verdict, x.parts, x.runId]), [["rechazo", ["diseno"], "r9"]]);
  assert.equal(card!.task, "Botón de exportar\nEn la lista de inspecciones", "el ticket no se ensucia con la corrección");

  // La corrección terminó bien en otra rama (que ya contiene la anterior): aceptar la une.
  git(root, "checkout", "-qb", "granja/r10", "granja/r9");
  writeFileSync(join(root, "boton.txt"), "v2\n");
  git(root, "commit", "-qam", "granja: margen");
  git(root, "checkout", "-q", "main");
  mkdirSync(join(root, ".git/granja/r10"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r10/run.json"), JSON.stringify({ id: "r10", task: "x", branch: "granja/r10", approved: true, reason: "", attempts: 1, steps: [] }));
  const lote = join(root, ".git/granja/lotes/1700000002");
  mkdirSync(lote, { recursive: true });
  writeFileSync(join(lote, "tarea-1.txt"), "corrección");
  writeFileSync(join(lote, "ticket-1.txt"), id);
  writeFileSync(join(lote, "resultado-1.json"), JSON.stringify({ id: "r10", approved: true, reason: "" }));
  assert.equal(board(root)[0]!.runId, "r10", "la tarjeta muestra la corrección, no la entrega rechazada");
  assert.deepEqual(reviewCard(root, id, { verdict: "acepto" }, deps), { merged: "granja/r10" });
  assert.equal(readFileSync(join(root, "boton.txt"), "utf8").trim(), "v2");
  assert.deepEqual(board(root)[0]!.reviews!.map((x) => x.verdict), ["rechazo", "acepto"]);
  assert.throws(() => reviewCard(root, id, { verdict: "acepto" }, deps), /terminada/, "ya hecha: no se revisa otra vez");
});

test("rechazos globales: se acumulan en ~/.arnes/rules/rechazos.md como regla raíz", () => {
  const home = fixture({});
  const before = process.env.ARNES_HOME;
  process.env.ARNES_HOME = home;
  try {
    const file = addRejectionRule("  El botón\nqueda pegado  ", ["Diseño (cómo se ve)"], new Date("2026-12-23T10:00:00Z"));
    addRejectionRule("Falta el mensaje de error", [], new Date("2026-12-24T10:00:00Z"));
    const text = readFileSync(file, "utf8");
    assert.equal(file, join(home, "rules", "rechazos.md"));
    assert.match(text, /^---\ndescription: .+\nroot: true\n---\n/);
    assert.match(text, /- \(2026-12-23, Diseño \(cómo se ve\)\) El botón queda pegado\n- \(2026-12-24\) Falta el mensaje de error\n$/);
    assert.throws(() => addRejectionRule("   ", []), /motivo/);
  } finally {
    if (before === undefined) delete process.env.ARNES_HOME;
    else process.env.ARNES_HOME = before;
  }
});

test("revisión: capturas marcadas mal van con su motivo y su ruta; las demás no se tocan", () => {
  const root = repo();
  const id = delivered(root, "r11");
  mkdirSync(join(root, ".git/granja/r11/capturas"), { recursive: true });
  writeFileSync(join(root, ".git/granja/r11/capturas/1-2.png"), "png");
  writeFileSync(join(root, ".git/granja/r11/capturas/1-4.png"), "png");
  writeFileSync(join(root, ".git/granja/r11/capturas/1-4.anotada.png"), "png con rayas");
  const launched: GranjaLaunch[] = [];
  const rules: string[] = [];
  const deps = { launch: (_r: string, l: GranjaLaunch) => (launched.push(l), { tareas: 1, log: "" }), rule: (c: string, p: string[]) => (rules.push(`${p.join("+")}: ${c}`), "rechazos.md") };

  assert.throws(() => reviewCard(root, id, { verdict: "rechazo", shots: [{ name: "1-2.png", nota: "Clic en Exportar", comment: "" }] }, deps), /Clic en Exportar/);
  assert.throws(() => reviewCard(root, id, { verdict: "rechazo", shots: [{ name: "../x", comment: "mal mal" }] }, deps), /captura inválida/);
  assert.equal(launched.length, 0);

  // Sin comentario general ni partes: basta con las capturas (cuenta como Diseño).
  reviewCard(root, id, { verdict: "rechazo", global: true, shots: [
    { name: "1-2.png", nota: "Clic en Exportar", comment: "El botón queda pegado al borde" },
    { name: "1-4.png", nota: "Ver archivo descargado", comment: "El mensaje desaparece muy rápido" },
  ] }, deps);
  const text = launched[0]!.tareas[0]!;
  assert.match(text, /rechazó: Diseño \(cómo se ve\)/);
  assert.match(text, /Pantallas que están mal \(las demás están bien; no las toques\):\n- «Clic en Exportar»: El botón queda pegado al borde \(captura: .+1-2\.png\)\n- «Ver archivo descargado»: El mensaje desaparece muy rápido \(captura con las marcas del usuario: .+1-4\.anotada\.png\)\n/, "si la rayó, va la marcada");
  assert.doesNotMatch(text, /Lo que dijo/);
  assert.deepEqual(rules, ["Diseño (cómo se ve): En «Clic en Exportar»: El botón queda pegado al borde", "Diseño (cómo se ve): En «Ver archivo descargado»: El mensaje desaparece muy rápido"]);
  assert.deepEqual(board(root)[0]!.reviews![0]!.shots!.map((x) => x.name), ["1-2.png", "1-4.png"]);
});
