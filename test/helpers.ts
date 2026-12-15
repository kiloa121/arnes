import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Crea un árbol de archivos temporal: { "ruta/relativa": "contenido" }. */
export function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arnes-test-"));
  for (const [path, content] of Object.entries(files)) {
    const abs = join(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}
