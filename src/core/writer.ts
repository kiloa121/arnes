// Escritura segura de archivos generados.
//
// Se guarda un manifiesto (`generated.json`) con lo que escribió el arnés.
//
// Archivos propios (mode "own"), se comparan por hash:
//   create    – no existe, se crea
//   update    – existe, es nuestro y no lo tocó nadie; cambia el contenido
//   unchanged – ya está como debe
//   adopt     – existe con el contenido exacto pero no estaba en el manifiesto
//   drift     – es nuestro pero alguien lo editó a mano  -> no se pisa sin --force
//   conflict  – existe y no es nuestro                     -> no se pisa sin --force
//   delete    – era nuestro, ya no se genera y nadie lo editó
//   orphan    – era nuestro, ya no se genera, pero lo editaron -> se deja
//
// Archivos compartidos con el usuario (mode "merge" para JSON/TOML, "block" para
// Markdown), típicos de la config global (~/.claude/settings.json, ~/.codex/config.toml…):
// solo se toca nuestra parte. El manifiesto guarda el parche aplicado para poder
// quitarlo después (`unmerge`) sin tocar lo del usuario. Siempre con copia previa.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { HARNESS_DIR, isPlainObject, parseFrontmatterLenient } from "./loader.ts";
import type { GeneratedFile, WriteMode } from "./types.ts";

export const MANIFEST_FILE = "generated.json";

export type Action =
  | "create"
  | "update"
  | "unchanged"
  | "adopt"
  | "drift"
  | "conflict"
  | "delete"
  | "orphan"
  | "unmerge";

export interface PlannedChange {
  path: string;
  action: Action;
  /** Contenido final del archivo. En `unmerge` sin contenido, el archivo se borra. */
  content?: string | Uint8Array;
  mode?: WriteMode;
  /** Parche aplicado (merge), para poder quitarlo después. */
  patch?: Record<string, unknown>;
  /** El archivo lo creó el arnés (al quitar lo nuestro, si queda vacío se borra). */
  created?: boolean;
  reason?: string;
}

type Format = "json" | "toml" | "md";

interface MergedEntry {
  format: Format;
  patch?: Record<string, unknown>;
  created: boolean;
}

export interface Manifest {
  version: 1;
  files: Record<string, string>;
  merged?: Record<string, MergedEntry>;
  /** Archivos que ya existían antes de arnes (adoptados): al dejar de generarse se sueltan, nunca se borran. */
  adopted?: string[];
}

export interface WriterOptions {
  /** Carpeta del manifiesto y las copias. Por defecto `<root>/.arnes`. */
  stateDir?: string;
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
const text = (c: string | Uint8Array): string => (typeof c === "string" ? c : Buffer.from(c).toString("utf8"));

function stateDirOf(root: string, opts: WriterOptions): string {
  return opts.stateDir ?? join(root, HARNESS_DIR);
}

export function readManifest(root: string, opts: WriterOptions = {}): Manifest {
  const p = join(stateDirOf(root, opts), MANIFEST_FILE);
  if (!existsSync(p)) return { version: 1, files: {} };
  return JSON.parse(readFileSync(p, "utf8")) as Manifest;
}

export function plan(root: string, files: GeneratedFile[], opts: WriterOptions = {}): PlannedChange[] {
  const manifest = readManifest(root, opts);
  const changes: PlannedChange[] = [];
  const planned = new Set<string>();

  for (const f of files) {
    planned.add(f.path);
    if (f.mode && f.mode !== "own") {
      changes.push(planMerged(root, f, f.mode, manifest.merged?.[f.path]));
      continue;
    }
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
    } else if (!known && equivalentMarkdown(abs, f)) {
      // Mismo frontmatter y cuerpo con otro formato (p. ej. una skill importada): se adopta.
      changes.push({ path: f.path, action: "adopt", content: f.content, reason: "equivalente: se normaliza el formato" });
    } else if (!known) {
      changes.push({ path: f.path, action: "conflict", content: f.content });
    } else if (current !== known) {
      changes.push({ path: f.path, action: "drift", content: f.content });
    } else {
      changes.push({ path: f.path, action: "update", content: f.content });
    }
  }

  const adopted = new Set(manifest.adopted ?? []);
  for (const [path, hash] of Object.entries(manifest.files)) {
    if (planned.has(path)) continue;
    const abs = join(root, path);
    if (!existsSync(abs)) continue;
    if (adopted.has(path)) {
      changes.push({ path, action: "orphan", reason: "existía antes de arnes: se conserva" });
      continue;
    }
    const edited = readHash(abs) !== hash;
    changes.push({ path, action: edited ? "orphan" : "delete" });
  }

  for (const [path, entry] of Object.entries(manifest.merged ?? {})) {
    if (planned.has(path)) continue;
    changes.push(planUnmerge(root, path, entry));
  }

  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

function planMerged(root: string, f: GeneratedFile, mode: WriteMode, prev?: MergedEntry): PlannedChange {
  const abs = join(root, f.path);
  const exists = existsSync(abs);
  const current = exists ? readFileSync(abs, "utf8") : "";
  const format: Format = mode === "block" ? "md" : formatOf(f.path);
  const created = prev?.created ?? !exists;
  try {
    if (format === "md") {
      const next = withBlock(current, text(f.content));
      const same = exists && norm(current) === norm(next);
      return { path: f.path, action: exists ? (same ? "unchanged" : "update") : "create", content: next, mode, created };
    }
    const patch = parseDoc(format, text(f.content));
    const before = parseDoc(format, current);
    const base = prev?.patch ? unmergePatch(before, prev.patch) : before;
    const merged = mergePatch(base, patch);
    // Se compara el contenido, no el formato: no se reescribe un archivo solo por la indentación.
    const same = exists && isDeepStrictEqual(before, merged);
    return {
      path: f.path,
      action: exists ? (same ? "unchanged" : "update") : "create",
      content: same ? current : serialize(format, merged),
      mode,
      patch,
      created,
    };
  } catch (e) {
    return { path: f.path, action: "conflict", mode, reason: `no se pudo leer: ${(e as Error).message}` };
  }
}

function planUnmerge(root: string, path: string, entry: MergedEntry): PlannedChange {
  const abs = join(root, path);
  const mode: WriteMode = entry.format === "md" ? "block" : "merge";
  if (!existsSync(abs)) return { path, action: "unmerge", mode };
  const current = readFileSync(abs, "utf8");
  try {
    if (entry.format === "md") {
      const next = withBlock(current, null);
      return { path, action: "unmerge", mode, content: !next.trim() && entry.created ? undefined : next };
    }
    const obj = entry.patch ? unmergePatch(parseDoc(entry.format, current), entry.patch) : parseDoc(entry.format, current);
    const empty = Object.keys(obj).length === 0;
    return { path, action: "unmerge", mode, content: empty && entry.created ? undefined : serialize(entry.format, obj) };
  } catch (e) {
    return { path, action: "conflict", mode, reason: `no se pudo leer: ${(e as Error).message}` };
  }
}

export interface ApplyOptions extends WriterOptions {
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
  const stateDir = stateDirOf(root, opts);
  const manifest = readManifest(root, opts);
  const merged: Record<string, MergedEntry> = { ...manifest.merged };
  const adopted = new Set(manifest.adopted ?? []);
  const result: ApplyResult = { written: [], deleted: [], skipped: [], backups: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  const backup = (path: string) => {
    if (!existsSync(join(root, path))) return;
    const dest = join(stateDir, ".state", "backups", stamp, path);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(root, path), dest);
    result.backups.push(dest);
  };
  const remove = (path: string) => {
    rmSync(join(root, path));
    result.deleted.push(path);
    // Quita las carpetas que quedaron vacías (p. ej. una skill entera), sin salir de root.
    for (let dir = dirname(path); dir && dir !== "." && dir !== "/"; dir = dirname(dir)) {
      const abs = join(root, dir);
      if (!existsSync(abs) || readdirSync(abs).length) break;
      rmdirSync(abs);
    }
  };
  const write = (path: string, content: string | Uint8Array) => {
    const abs = join(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
    result.written.push(path);
  };

  for (const c of changes) {
    const abs = join(root, c.path);

    if (c.mode && c.mode !== "own") {
      const format: Format = c.mode === "block" ? "md" : formatOf(c.path);
      const entry = (): MergedEntry => ({ format, ...(c.patch ? { patch: c.patch } : {}), created: !!c.created });
      switch (c.action) {
        case "create":
        case "update":
          backup(c.path); // archivo del usuario: siempre con copia antes de tocarlo
          write(c.path, c.content ?? "");
          merged[c.path] = entry();
          break;
        case "unchanged":
          merged[c.path] = entry();
          break;
        case "unmerge":
          if (existsSync(abs)) {
            backup(c.path);
            if (c.content === undefined) remove(c.path);
            else {
              write(c.path, c.content);
            }
          }
          delete merged[c.path];
          break;
        default:
          // conflict: el archivo no se pudo leer (JSON inválido, comentarios…); --force no aplica.
          result.skipped.push(c);
      }
      continue;
    }

    switch (c.action) {
      case "unchanged":
        manifest.files[c.path] = sha256(c.content ?? "");
        break;
      case "adopt":
        if (readHash(abs) !== sha256(c.content ?? "")) {
          backup(c.path);
          write(c.path, c.content ?? "");
        }
        manifest.files[c.path] = sha256(c.content ?? "");
        adopted.add(c.path);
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
        write(c.path, c.content ?? "");
        manifest.files[c.path] = sha256(c.content ?? "");
        break;
      case "delete":
        remove(c.path);
        delete manifest.files[c.path];
        adopted.delete(c.path);
        break;
      case "orphan":
        // Ya no se genera pero tiene ediciones manuales (o existía antes): se suelta sin borrar.
        delete manifest.files[c.path];
        adopted.delete(c.path);
        result.skipped.push(c);
        break;
    }
  }

  const out: Manifest = { version: 1, files: sortKeys(manifest.files) };
  if (Object.keys(merged).length) out.merged = sortKeys(merged);
  const keptAdopted = [...adopted].filter((p) => p in out.files).sort();
  if (keptAdopted.length) out.adopted = keptAdopted;
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, MANIFEST_FILE), JSON.stringify(out, null, 2) + "\n");
  return result;
}

function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

/** ¿El archivo existente es el mismo Markdown con frontmatter, salvo formato? */
function equivalentMarkdown(abs: string, f: GeneratedFile): boolean {
  if (!f.path.endsWith(".md") || typeof f.content !== "string") return false;
  try {
    const a = parseFrontmatterLenient(readFileSync(abs, "utf8"));
    const b = parseFrontmatterLenient(f.content);
    return isDeepStrictEqual(a.data, b.data) && norm(a.body).trim() === norm(b.body).trim();
  } catch {
    return false;
  }
}

// ---------- fusión de JSON/TOML ----------

function formatOf(path: string): Format {
  return path.endsWith(".toml") ? "toml" : path.endsWith(".json") ? "json" : "md";
}

const norm = (s: string): string => s.replace(/\r\n/g, "\n");

function parseDoc(format: Format, src: string): Record<string, unknown> {
  if (!src.trim()) return {};
  const v = format === "toml" ? parseToml(src) : JSON.parse(src);
  if (!isPlainObject(v)) throw new Error("se esperaba un objeto en la raíz");
  // smol-toml devuelve objetos sin prototipo: se normalizan.
  return JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
}

function serialize(format: Format, obj: Record<string, unknown>): string {
  return format === "toml" ? stringifyToml(obj) + "\n" : JSON.stringify(obj, null, 2) + "\n";
}

const clone = <T>(v: T): T => structuredClone(v);

/** Fusiona `patch` en `base`: objetos en profundidad, arreglos sin duplicar, escalares reemplazan. */
export function mergePatch(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = clone(base);
  for (const [k, pv] of Object.entries(patch)) {
    const tv = out[k];
    if (isPlainObject(pv) && isPlainObject(tv)) out[k] = mergePatch(tv, pv);
    else if (Array.isArray(pv) && Array.isArray(tv)) {
      out[k] = [...tv, ...pv.filter((x) => !tv.some((y) => isDeepStrictEqual(x, y))).map(clone)];
    } else out[k] = clone(pv);
  }
  return out;
}

/**
 * Quita de `base` lo que puso `patch`: claves con el mismo valor, elementos de
 * arreglo idénticos y contenedores que quedan vacíos. Lo del usuario se queda.
 */
export function unmergePatch(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = clone(base);
  for (const [k, pv] of Object.entries(patch)) {
    if (!(k in out)) continue;
    const tv = out[k];
    if (isPlainObject(pv) && isPlainObject(tv)) {
      const rest = unmergePatch(tv, pv);
      if (Object.keys(rest).length) out[k] = rest;
      else delete out[k];
    } else if (Array.isArray(pv) && Array.isArray(tv)) {
      const rest = tv.filter((x) => !pv.some((y) => isDeepStrictEqual(x, y)));
      if (rest.length) out[k] = rest;
      else delete out[k];
    } else if (isDeepStrictEqual(tv, pv)) {
      delete out[k];
    }
  }
  return out;
}

// ---------- bloque gestionado en Markdown ----------

const BLOCK_BEGIN = "<!-- >>> arnes: bloque generado, no lo edites (se regenera con arnes sync) >>> -->";
const BLOCK_END = "<!-- <<< arnes <<< -->";
const BLOCK_RE = /<!-- >>> arnes[^\n]*-->[\s\S]*?<!-- <<< arnes <<< -->\n?/;

/** Pone `body` dentro del bloque del arnés (o lo quita con null) sin tocar el resto. */
export function withBlock(existing: string, body: string | null): string {
  const src = norm(existing);
  if (body === null) {
    const stripped = src.replace(BLOCK_RE, "").replace(/\n{3,}/g, "\n\n").trim();
    return stripped ? stripped + "\n" : "";
  }
  const block = `${BLOCK_BEGIN}\n${body.trim()}\n${BLOCK_END}\n`;
  if (BLOCK_RE.test(src)) return src.replace(BLOCK_RE, () => block);
  const rest = src.trimEnd();
  return (rest ? rest + "\n\n" : "") + block;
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
