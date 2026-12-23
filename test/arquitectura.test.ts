// Reglas de arquitectura deterministas: si una capa importa de donde no debe, `npm run check` falla.
// Es el escalón fuerte de la escalera del jardín (mejor que una regla en markdown): no depende de que
// la IA se acuerde. Para añadir una regla: una línea en RULES con su motivo.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");

/** [capa que importa, capa prohibida, motivo, archivos permitidos]. Las rutas son carpetas bajo src/. */
const RULES: [string, string, string, string[]?][] = [
  ["core", "ui", "el núcleo no conoce la interfaz: la interfaz usa el núcleo, no al revés"],
  ["core", "cli", "el núcleo no conoce la terminal"],
  ["adapters", "ui", "los adaptadores son funciones puras del núcleo"],
  ["adapters", "cli", "los adaptadores son funciones puras del núcleo"],
  ["guardian", "ui", "el guardián es autónomo"],
  ["guardian", "cli", "el guardián es autónomo"],
  ["brain", "ui", "el hook del cerebro es autónomo"],
  ["brain", "cli", "el hook del cerebro es autónomo"],
  ["cli", "ui", "la terminal solo arranca la interfaz; la lógica que comparten vive en core", ["ui/server.ts"]],
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs|js)$/.test(n) ? [p] : [];
  });
}

/** Importaciones relativas de un archivo, resueltas a ruta bajo src/ (p. ej. "ui/api.ts"). */
export function imports(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1] ?? m[2] ?? "";
    if (spec.startsWith(".")) out.push(relative(SRC, resolve(dirname(file), spec)).replace(/\\/g, "/"));
  }
  return out;
}

const layerOf = (path: string) => path.split("/")[0] ?? "";

test("arquitectura: ninguna capa importa de una capa prohibida", () => {
  const violations: string[] = [];
  for (const file of files(SRC)) {
    const from = layerOf(relative(SRC, file).replace(/\\/g, "/"));
    for (const target of imports(file)) {
      for (const [a, b, why, allow = []] of RULES) {
        if (from === a && layerOf(target) === b && !allow.includes(target)) violations.push(`${relative(ROOT, file)} → ${target}: ${why}`);
      }
    }
  }
  assert.deepEqual(violations, [], `\n${violations.join("\n")}`);
});

test("arquitectura: el detector de importaciones ve import, export from e import()", () => {
  const sample = join(SRC, "core", "loader.ts");
  assert.ok(imports(sample).some((p) => p.startsWith("core/")), "debe ver los imports relativos de loader.ts");
});

// Página de la interfaz (src/ui/web, módulos ES sin build): los imports deben existir, y base.js
// no importa de nadie para evaluarse primero (si no, una constante de otro módulo aún no existiría).
const WEB = join(SRC, "ui", "web");

test("arquitectura web: cada nombre importado existe en su módulo", () => {
  const exported = (f: string) => new Set([...readFileSync(join(WEB, f), "utf8").matchAll(/^export (?:async\s+)?(?:function|const|let)\s+([\w$]+)/gm)].map((m) => m[1]));
  const missing: string[] = [];
  for (const f of readdirSync(WEB).filter((n) => n.endsWith(".js"))) {
    for (const m of readFileSync(join(WEB, f), "utf8").matchAll(/^import \{([^}]+)\} from "\.\/([\w]+\.js)";/gm)) {
      const have = exported(m[2]!);
      for (const name of m[1]!.split(",").map((s) => s.trim())) if (!have.has(name)) missing.push(`${f}: ${name} no está en ${m[2]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("arquitectura web: base.js no importa de otros módulos", () => {
  assert.doesNotMatch(readFileSync(join(WEB, "base.js"), "utf8"), /^import /m);
});
