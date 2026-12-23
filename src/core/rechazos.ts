// Lo que el usuario rechaza en una entrega queda como regla global (~/.arnes/rules/rechazos.md):
// la capa global llega a todas las IAs de todos los proyectos al sincronizar.

import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arnesHome } from "./loader.ts";

const HEADER = `---
description: Lo que el usuario rechazó en entregas anteriores; no lo repitas en ningún proyecto.
root: true
---
# Rechazos del usuario: no los repitas

`;

/** Añade el motivo de un rechazo a la regla global. Devuelve el archivo tocado. */
export function addRejectionRule(comment: string, parts: string[], date = new Date()): string {
  const text = comment.replace(/\s+/g, " ").trim();
  if (!text) throw new Error("el rechazo no tiene motivo");
  const dir = join(arnesHome(), "rules");
  const file = join(dir, "rechazos.md");
  mkdirSync(dir, { recursive: true });
  if (!existsSync(file)) writeFileSync(file, HEADER);
  appendFileSync(file, `- (${date.toISOString().slice(0, 10)}${parts.length ? `, ${parts.join(" y ")}` : ""}) ${text}\n`);
  return file;
}
