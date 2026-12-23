// Contrato TS ↔ Rust: lo que Node lee de la granja tiene que coincidir con lo que granja/ escribe.
// Si alguien cambia un nombre en un lado y no en el otro, este test falla en `npm run check`.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { GRANJA_AGENTS, granjaWorktrees } from "../src/core/granja.ts";

const GRANJA = resolve(import.meta.dirname, "..", "granja", "src");
const rust = (f: string) => readFileSync(join(GRANJA, f), "utf8");

test("contrato granja: las IAs y sus comandos son los de config.rs", () => {
  const config = rust("config.rs");
  const inRust = [...config.matchAll(/insert\(\s*"([\w-]+)"\.into\(\),\s*spec\(\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual([...GRANJA_AGENTS].sort(), inRust.sort());
});

test("contrato granja: los pasos que la interfaz reconoce existen en pipeline.rs", () => {
  const labels = [...rust("pipeline.rs").matchAll(/Kind::\w+ => "([^"]+)"/g)].map((m) => m[1]);
  for (const step of ["preparar", "implementa", "verifica", "QA", "revisa", "audita", "flujo"]) assert.ok(labels.includes(step), `pipeline.rs ya no tiene el paso ${step}`);
});

test("contrato granja: archivos del lote y carpeta de worktrees", () => {
  const lote = rust("lote.rs");
  for (const f of ["tarea-{n}.txt", "ticket-{n}.txt", "resultado-{n}.json"]) assert.ok(lote.includes(`"${f}"`), `lote.rs ya no escribe ${f}`);
  const pipeline = rust("pipeline.rs");
  assert.ok(pipeline.includes('"GRANJA_HOME"') && pipeline.includes('"worktrees"'), "pipeline.rs cambió dónde guarda los worktrees");
  const prev = process.env.GRANJA_HOME;
  process.env.GRANJA_HOME = "/g";
  try {
    assert.equal(granjaWorktrees(), join("/g", "worktrees"));
  } finally {
    if (prev === undefined) delete process.env.GRANJA_HOME;
    else process.env.GRANJA_HOME = prev;
  }
});

test("contrato granja: las opciones que arma granjaArgs existen en `granja paralelo`", () => {
  const main = rust("main.rs");
  const block = main.slice(main.indexOf("Paralelo {"), main.indexOf("/// Lista las ejecuciones"));
  for (const field of ["tickets: Vec<String>", "desde: Option<String>", "sin_orca: bool"]) assert.ok(block.includes(field), `Paralelo ya no acepta ${field}`);
  assert.ok(main.includes("struct RoleArgs") && /implementa: Option<String>[\s\S]*sin_revision: bool/.test(main), "cambiaron los roles de la CLI");
});
