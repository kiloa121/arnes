// Jardín: busca las malas hierbas (.arnes/jardin/*.md) en todo el código del repo.
// Es una búsqueda por patrón, sin IA: gratis e instantánea. El bloqueo al escribir
// lo hace el guardián (src/guardian/runtime.mjs: findWeed) con las mismas reglas.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: runtime en JS puro (se incrusta en los scripts generados)
import { weedApplies } from "../guardian/runtime.mjs";
import type { Weed } from "./schema.ts";
import { readManifest } from "./writer.ts";

export interface WeedHit {
  weed: string;
  file: string;
  line: number;
  text: string;
}

const MAX_BYTES = 1_000_000;

/** Archivos del repo según git (respeta .gitignore), incluidos los nuevos sin commitear. */
function repoFiles(root: string): string[] {
  const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out.split("\0").filter(Boolean);
}

export function scanWeeds(root: string, weeds: Weed[]): WeedHit[] {
  if (!weeds.length) return [];
  // .arnes/ define las hierbas y lo generado por arnes las cita: no cuentan.
  const generated = new Set(Object.keys(readManifest(root).files));
  const hits: WeedHit[] = [];
  for (const file of repoFiles(root)) {
    if (file.startsWith(".arnes/") || generated.has(file)) continue;
    const applicable = weeds.filter((w) => weedApplies(w, file));
    if (!applicable.length) continue;
    const abs = join(root, file);
    let text: string;
    try {
      if (statSync(abs).size > MAX_BYTES) continue;
      text = readFileSync(abs, "utf8");
    } catch {
      continue; // borrado o ilegible
    }
    if (text.includes("\0")) continue; // binario
    const lines = text.split(/\r?\n/);
    for (const w of applicable) {
      const re = new RegExp(w.pattern, w.flags ?? "");
      lines.forEach((l, i) => {
        if (re.test(l)) hits.push({ weed: w.id, file, line: i + 1, text: l.trim().slice(0, 200) });
      });
    }
  }
  return hits;
}

/** Texto de la tarea para que la granja arranque una mala hierba de todo el repo. */
export function weedTask(w: Weed, hits: WeedHit[]): string {
  const where = hits.slice(0, 60).map((h) => `- ${h.file}:${h.line}  ${h.text}`);
  return [
    `Arranca la mala hierba "${w.title}" (${w.id}) de todo el repo.`,
    `Forma correcta: ${w.fix}`,
    w.body.trim() ? `Por qué: ${w.body.trim()}` : "",
    `Aparece en ${hits.length} sitio(s):`,
    ...where,
    hits.length > 60 ? `- … y ${hits.length - 60} más (búscalos con \`arnes jardin\`)` : "",
    "Corrige cada sitio de la forma correcta sin cambiar el comportamiento. Al terminar, `arnes jardin` no debe encontrar ninguna.",
  ]
    .filter(Boolean)
    .join("\n");
}
