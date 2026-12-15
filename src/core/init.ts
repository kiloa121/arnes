// Crear `.arnes/` en un proyecto (lo usan `arnes init` y la interfaz al elegir una carpeta nueva).

import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findProfile, HARNESS_DIR, HarnessError } from "./loader.ts";

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), "../../templates");

/**
 * Copia las plantillas del repo y del cerebro. Sin `profiles` hereda `base` si existe.
 * Devuelve los perfiles heredados.
 */
export function initRepo(dir: string, profiles?: string[]): string[] {
  const dest = join(dir, HARNESS_DIR);
  if (existsSync(dest)) throw new HarnessError(`${dest} ya existe`);
  cpSync(join(TEMPLATES, "repo"), dest, { recursive: true });
  cpSync(join(TEMPLATES, "brain"), join(dest, "brain"), { recursive: true });
  const list = profiles ?? (findProfile("base") ? ["base"] : []);
  if (list.length) {
    const cfg = join(dest, "arnes.yaml");
    writeFileSync(cfg, readFileSync(cfg, "utf8").replace(/^extends: \[\]$/m, `extends: [${list.join(", ")}]`));
  }
  return list;
}
