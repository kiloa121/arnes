// Repos donde se ejecutó `arnes sync`, para que la interfaz pueda cambiar entre ellos.
// Se guarda en ~/.arnes/.state/repos.json (propio de esta máquina, no se versiona).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { arnesHome, HARNESS_DIR } from "./loader.ts";

const MAX = 30;
const file = () => join(arnesHome(), ".state", "repos.json");

function read(): string[] {
  try {
    const v = JSON.parse(readFileSync(file(), "utf8"));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Anota un repo (el más reciente primero). */
export function rememberRepo(root: string): void {
  const abs = resolve(root);
  const list = [abs, ...read().filter((r) => r !== abs)].slice(0, MAX);
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), JSON.stringify(list, null, 2) + "\n");
}

/** Repos conocidos que siguen existiendo con su .arnes/. */
export function knownRepos(): string[] {
  return read().filter((r) => existsSync(join(r, HARNESS_DIR, "arnes.yaml")));
}
