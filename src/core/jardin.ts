// Jardín: busca las malas hierbas (.arnes/jardin/*.md) en todo el código del repo.
// Es una búsqueda por patrón, sin IA: gratis e instantánea. El bloqueo al escribir
// lo hace el guardián (src/guardian/runtime.mjs: findWeed) con las mismas reglas.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: runtime en JS puro (se incrusta en los scripts generados)
import { weedApplies } from "../guardian/runtime.mjs";
import type { Weed } from "./schema.ts";
import { launchGranja } from "./granja.ts";
import { loadHarness } from "./loader.ts";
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
    // Sobre el texto entero (como el guardián), para que casen también los patrones de varias líneas.
    const lines = text.split(/\r?\n/);
    for (const w of applicable) {
      const re = new RegExp(w.pattern, (w.flags ?? "").replace(/g/g, "") + "g");
      const seen = new Set<number>();
      for (const m of text.matchAll(re)) {
        const line = text.slice(0, m.index).split("\n").length;
        if (seen.has(line)) continue;
        seen.add(line);
        hits.push({ weed: w.id, file, line, text: (lines[line - 1] ?? "").trim().slice(0, 200) });
      }
    }
  }
  return hits;
}

/**
 * Malas hierbas nuevas respecto a una rama o commit base: una aparición cuenta si su línea no
 * estaba en ese archivo en la base (mismo criterio que el guardián: lo heredado no bloquea).
 * Es lo que usan el CI y la granja para fallar solo por lo que trae el cambio.
 */
export function newWeedHits(root: string, weeds: Weed[], base: string): WeedHit[] {
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], { cwd: root, stdio: "ignore" });
  } catch {
    throw new Error(`no existe la rama base "${base}"`);
  }
  const before = new Map<string, Set<string>>();
  const linesAt = (file: string): Set<string> => {
    let set = before.get(file);
    if (!set) {
      let text = "";
      try {
        text = execFileSync("git", ["show", `${base}:${file}`], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        text = ""; // el archivo no existía en la base: todo es nuevo
      }
      set = new Set(text.split(/\r?\n/).map((l) => l.trim().slice(0, 200)));
      before.set(file, set);
    }
    return set;
  };
  return scanWeeds(root, weeds)
    .filter((h) => !linesAt(h.file).has(h.text))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export interface GardenArea {
  path: string;
  files: number;
  /** Apariciones por mala hierba (id → número). */
  weeds: Record<string, number>;
}

const SPLIT_DIRS = new Set(["src", "lib", "app", "apps", "packages", "crates"]);

/** Zona del código de un archivo: src/<x>, otra carpeta de primer nivel o la raíz. */
export function codeArea(file: string): string {
  const parts = file.split("/");
  if (parts.length === 1) return "(raíz)";
  if (SPLIT_DIRS.has(parts[0]!) && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return parts[0]!;
}

/** El código como jardín: zonas con cuántos archivos tienen y qué malas hierbas crecen en cada una. */
export function gardenAreas(root: string, hits: WeedHit[], max = 12): GardenArea[] {
  const generated = new Set(Object.keys(readManifest(root).files));
  const areas = new Map<string, GardenArea>();
  const area = (path: string) => {
    let a = areas.get(path);
    if (!a) areas.set(path, (a = { path, files: 0, weeds: {} }));
    return a;
  };
  for (const file of repoFiles(root)) {
    if (file.startsWith(".") || file.includes("/.") || generated.has(file)) continue;
    area(codeArea(file)).files++;
  }
  for (const h of hits) {
    const w = area(codeArea(h.file)).weeds;
    w[h.weed] = (w[h.weed] ?? 0) + 1;
  }
  const all = [...areas.values()].sort((a, b) => b.files - a.files || a.path.localeCompare(b.path));
  const weedy = all.filter((a) => Object.keys(a.weeds).length);
  const rest = all.filter((a) => !Object.keys(a.weeds).length).slice(0, Math.max(0, max - weedy.length));
  return [...weedy, ...rest].sort((a, b) => b.files - a.files || a.path.localeCompare(b.path));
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

/** Lanza la granja para arrancar una mala hierba de todo el repo (como un lote de una tarea). */
export function arrancar(repo: string, id: string) {
  const h = loadHarness(repo);
  const w = h.weeds.find((x) => x.id === id);
  if (!w) throw new Error(`no existe la mala hierba ${id}`);
  const hits = scanWeeds(repo, [w]);
  if (!hits.length) throw new Error(`${id} no aparece en el repo: nada que arrancar`);
  return launchGranja(repo, { tareas: [weedTask(w, hits)] });
}
