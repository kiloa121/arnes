// Escritura segura de archivos generados.
//
// Se guarda un manifiesto (`.arnes/generated.json`) con el hash de cada
// archivo que escribió el arnés. Con eso distinguimos:
//   create    – no existe, se crea
//   update    – existe, es nuestro y no lo tocó nadie; cambia el contenido
//   unchanged – ya está como debe
//   adopt     – existe con el contenido exacto pero no estaba en el manifiesto
//   drift     – es nuestro pero alguien lo editó a mano  -> no se pisa sin --force
//   conflict  – existe y no es nuestro                     -> no se pisa sin --force
//   delete    – era nuestro, ya no se genera y nadie lo editó
//   orphan    – era nuestro, ya no se genera, pero lo editaron -> se deja
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { HARNESS_DIR } from "./loader.ts";
import type { GeneratedFile } from "./types.ts";

export const MANIFEST_FILE = "generated.json";

export type Action = "create" | "update" | "unchanged" | "adopt" | "drift" | "conflict" | "delete" | "orphan";

export interface PlannedChange {
  path: string;
  action: Action;
  content?: string | Uint8Array;
}

export interface Manifest {
  version: 1;
  files: Record<string, string>;
}

/**
 * Hash estable: en texto se normalizan finales de línea (el CRLF que pone git
 * en Windows no cuenta como edición); los binarios se hashean tal cual.
 */
export function sha256(content: string | Uint8Array): string {
  const buf = Buffer.from(content as Uint8Array);
  const data = buf.includes(0) ? buf : Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"));
  return createHash("sha256").update(data).digest("hex");
}

const readHash = (abs: string): string => sha256(readFileSync(abs));

function manifestPath(root: string): string {
  return join(root, HARNESS_DIR, MANIFEST_FILE);
}

export function readManifest(root: string): Manifest {
  const p = manifestPath(root);
  if (!existsSync(p)) return { version: 1, files: {} };
  return JSON.parse(readFileSync(p, "utf8")) as Manifest;
}

export function plan(root: string, files: GeneratedFile[]): PlannedChange[] {
  const manifest = readManifest(root);
  const changes: PlannedChange[] = [];
  const planned = new Set<string>();

  for (const f of files) {
    planned.add(f.path);
    const abs = join(root, f.path);
    const known = manifest.files[f.path];
    if (!existsSync(abs)) {
      changes.push({ path: f.path, action: "create", content: f.content });
      continue;
    }
    const current = readHash(abs);
    const next = sha256(f.content);
    if (current === next) {
      changes.push({ path: f.path, action: known ? "unchanged" : "adopt", content: f.content });
    } else if (!known) {
      changes.push({ path: f.path, action: "conflict", content: f.content });
    } else if (current !== known) {
      changes.push({ path: f.path, action: "drift", content: f.content });
    } else {
      changes.push({ path: f.path, action: "update", content: f.content });
    }
  }

  for (const [path, hash] of Object.entries(manifest.files)) {
    if (planned.has(path)) continue;
    const abs = join(root, path);
    if (!existsSync(abs)) continue;
    const edited = readHash(abs) !== hash;
    changes.push({ path, action: edited ? "orphan" : "delete" });
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

export interface ApplyOptions {
  /** Pisar archivos con drift/conflicto (con copia de seguridad previa). */
  force?: boolean;
}

export interface ApplyResult {
  written: string[];
  deleted: string[];
  skipped: PlannedChange[];
  backups: string[];
}

export function apply(root: string, changes: PlannedChange[], opts: ApplyOptions = {}): ApplyResult {
  const manifest = readManifest(root);
  const result: ApplyResult = { written: [], deleted: [], skipped: [], backups: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  const backup = (path: string) => {
    const dest = join(root, HARNESS_DIR, ".state", "backups", stamp, path);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(root, path), dest);
    result.backups.push(dest);
  };

  for (const c of changes) {
    const abs = join(root, c.path);
    switch (c.action) {
      case "unchanged":
      case "adopt":
        manifest.files[c.path] = sha256(c.content ?? "");
        break;
      case "drift":
      case "conflict":
        if (!opts.force) {
          result.skipped.push(c);
          break;
        }
        backup(c.path);
      // falls through
      case "create":
      case "update":
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, c.content ?? "");
        manifest.files[c.path] = sha256(c.content ?? "");
        result.written.push(c.path);
        break;
      case "delete":
        rmSync(abs);
        delete manifest.files[c.path];
        result.deleted.push(c.path);
        break;
      case "orphan":
        // Ya no se genera pero tiene ediciones manuales: se suelta sin borrar.
        delete manifest.files[c.path];
        result.skipped.push(c);
        break;
    }
  }

  manifest.files = Object.fromEntries(Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b)));
  mkdirSync(join(root, HARNESS_DIR), { recursive: true });
  writeFileSync(manifestPath(root), JSON.stringify(manifest, null, 2) + "\n");
  return result;
}

// ---------- .gitignore con bloque gestionado ----------

/** Varios bloques pueden convivir en un mismo .gitignore si tienen distinta etiqueta. */
export function gitignoreContent(existing: string, paths: string[], label = "archivos generados"): string {
  const BEGIN = `# >>> arnes: ${label} (no editar este bloque) >>>`;
  const END = `# <<< arnes: ${label} <<<`;
  const block = paths.length ? [BEGIN, ...paths.map((p) => `/${p}`), END].join("\n") : "";
  const re = new RegExp(`${escapeRe(BEGIN)}[\\s\\S]*?${escapeRe(END)}\\n?`);
  const stripped = existing.replace(re, "").replace(/\n+$/, "");
  if (!block) return stripped ? stripped + "\n" : "";
  return (stripped ? stripped + "\n\n" : "") + block + "\n";
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
