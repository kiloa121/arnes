// Importar skills desde repos git (GitHub u otros) a una capa (.arnes del
// repo o un perfil). Nunca se ejecuta nada del repo descargado: solo se copian
// archivos. Cada import queda registrado en `sources.yaml` con commit y hash
// por skill, para poder actualizar sin pisar ediciones locales.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import YAML from "yaml";
import { HarnessError, parseFrontmatterLenient, renderFrontmatter } from "./loader.ts";
import { gitignoreContent } from "./writer.ts";
import { SkillFrontmatter } from "./schema.ts";

export const SOURCES_FILE = "sources.yaml";

export interface SourceSpec {
  /** Clave legible: owner/repo. */
  key: string;
  url: string;
  ref?: string;
}

/** Acepta `owner/repo`, `owner/repo@ref`, URL https o ruta local. */
export function parseSource(spec: string): SourceSpec {
  const [base, ref] = spec.split("@").length === 2 && !spec.startsWith("git@") ? spec.split("@") : [spec, undefined];
  const s = base!;
  if (/^[\w.-]+\/[\w.-]+$/.test(s)) return { key: s, url: `https://github.com/${s}.git`, ref };
  const gh = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+))?\/?$/.exec(s);
  if (gh) return { key: `${gh[1]}/${gh[2]}`, url: `https://github.com/${gh[1]}/${gh[2]}.git`, ref: ref ?? gh[3] };
  if (existsSync(s)) return { key: basename(s), url: s, ref };
  if (/^(https?:|git@)/.test(s)) return { key: s.replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/"), url: s, ref };
  throw new HarnessError(`origen no reconocido: ${spec} (usa owner/repo, una URL o una ruta)`);
}

export interface FetchedRepo {
  dir: string;
  commit: string;
  license?: string;
  cleanup(): void;
}

export function fetchRepo(src: SourceSpec): FetchedRepo {
  const tmp = mkdtempSync(join(tmpdir(), "arnes-src-"));
  const dir = join(tmp, "repo");
  const args = ["clone", "--quiet", "--depth", "1", ...(src.ref ? ["--branch", src.ref] : []), src.url, dir];
  try {
    execFileSync("git", args, { stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    const msg = (e as { stderr?: Buffer }).stderr?.toString().trim();
    throw new HarnessError(`no se pudo clonar ${src.url}${msg ? `: ${msg}` : ""}`);
  }
  const commit = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const licFile = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  const license = licFile ? detectLicense(readFileSync(join(dir, licFile), "utf8")) : undefined;
  return { dir, commit, license, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

function detectLicense(text: string): string {
  const head = text.slice(0, 400);
  if (/MIT License/i.test(head)) return "MIT";
  if (/Apache License/i.test(head)) return "Apache-2.0";
  if (/BSD/i.test(head)) return "BSD";
  if (/GNU GENERAL PUBLIC/i.test(head)) return "GPL";
  return head.split("\n")[0]?.trim() || "desconocida";
}

export interface DiscoveredSkill {
  name: string;
  description: string;
  dir: string;
  /** Archivos ejecutables que conviene revisar antes de usar. */
  scripts: string[];
  error?: string;
  /** SKILL.md con el YAML laxo del autor reescrito válido. */
  fixed?: string;
}

const SKIP_DIRS = new Set([".git", "node_modules", "tests", "test", ".github"]);
const SCRIPT_RE = /\.(sh|bash|ps1|py|js|mjs|cjs|ts|rb|exe|bat|cmd)$/i;

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const full = join(dir, e);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(e)) out.push(...walk(full, base));
    } else out.push(relative(base, full).split(sep).join("/"));
  }
  return out.sort();
}

/** Encuentra todas las carpetas con SKILL.md (sin anidar skills dentro de skills). */
export function discoverSkills(root: string): DiscoveredSkill[] {
  const found: DiscoveredSkill[] = [];
  const visit = (dir: string) => {
    if (existsSync(join(dir, "SKILL.md"))) {
      const { data, body, repaired } = parseFrontmatterLenient(readFileSync(join(dir, "SKILL.md"), "utf8"));
      const r = SkillFrontmatter.safeParse(data);
      const scripts = walk(dir).filter((f) => SCRIPT_RE.test(f));
      if (!r.success) {
        found.push({
          name: String(data.name ?? basename(dir)),
          description: String(data.description ?? ""),
          dir,
          scripts,
          error: r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        });
      } else {
        const fixed = repaired ? renderFrontmatter(data, body) : undefined;
        found.push({ name: r.data.name, description: r.data.description, dir, scripts, ...(fixed ? { fixed } : {}) });
      }
      return;
    }
    for (const e of readdirSync(dir)) {
      const full = join(dir, e);
      if (!SKIP_DIRS.has(e) && statSync(full).isDirectory()) visit(full);
    }
  };
  visit(root);
  // Repos multi-IA copian la misma skill (p. ej. `.openclaw/skills/x`): queda la canónica,
  // fuera de carpetas ocultas y la menos anidada.
  const rank = (d: DiscoveredSkill) => {
    const parts = relative(root, d.dir).split(sep);
    return (parts.some((p) => p.startsWith(".")) ? 1000 : 0) + parts.length;
  };
  const best = new Map<string, DiscoveredSkill>();
  for (const s of found) {
    const prev = best.get(s.name);
    if (!prev || rank(s) < rank(prev)) best.set(s.name, s);
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Hash estable del contenido de una carpeta (para detectar ediciones locales). */
export function treeHash(dir: string): string {
  const h = createHash("sha256");
  for (const f of walk(dir)) {
    h.update(f + "\0");
    h.update(readFileSync(join(dir, f)));
  }
  return h.digest("hex");
}

export interface SourceRecord {
  url: string;
  ref?: string;
  commit: string;
  license?: string;
  updated: string;
  skills: Record<string, string>; // nombre -> treeHash
}

export interface SourcesFile {
  /**
   * false: las skills importadas no se versionan (se listan en un bloque
   * gestionado de .gitignore y `arnes update` las restaura). Es lo normal en
   * perfiles personales. true: se versionan (útil en repos de equipo).
   */
  vendor?: boolean;
  sources: Record<string, SourceRecord>;
}

export function readSources(layerDir: string): SourcesFile {
  const p = join(layerDir, SOURCES_FILE);
  if (!existsSync(p)) return { sources: {} };
  return (YAML.parse(readFileSync(p, "utf8")) as SourcesFile) ?? { sources: {} };
}

function writeSources(layerDir: string, s: SourcesFile): void {
  const header = "# Skills importadas con `arnes add`. Lo mantiene arnes; `arnes update` las actualiza.\n";
  writeFileSync(join(layerDir, SOURCES_FILE), header + YAML.stringify(s));
  const gi = join(layerDir, ".gitignore");
  const existing = existsSync(gi) ? readFileSync(gi, "utf8") : "";
  const imported =
    s.vendor === false
      ? Object.values(s.sources)
          .flatMap((r) => Object.keys(r.skills))
          .sort()
          .map((n) => `skills/${n}/`)
      : [];
  const next = gitignoreContent(existing, imported, "skills importadas, se restauran con `arnes update`");
  if (next !== existing) writeFileSync(gi, next);
}

export interface AddResult {
  key: string;
  commit: string;
  license?: string;
  added: DiscoveredSkill[];
  skipped: { name: string; reason: string }[];
}

export interface AddOptions {
  /** Solo estos skills (por nombre). Vacío = todos los válidos. */
  only?: string[];
  force?: boolean;
  /** Para `update`: solo sobrescribe si la copia local no fue editada. */
  updateMode?: boolean;
  /** Solo al registrar el primer origen de la capa; ver SourcesFile.vendor. */
  vendor?: boolean;
}

export function addFromSource(layerDir: string, spec: string, opts: AddOptions = {}): AddResult {
  const src = parseSource(spec);
  const repo = fetchRepo(src);
  try {
    const all = discoverSkills(repo.dir);
    if (!all.length) throw new HarnessError(`${src.key} no contiene ningún SKILL.md`);
    const unknown = (opts.only ?? []).filter((n) => !all.some((s) => s.name === n));
    if (unknown.length) {
      throw new HarnessError(`no existen en ${src.key}: ${unknown.join(", ")}. Disponibles: ${all.map((s) => s.name).join(", ")}`);
    }

    const sources = readSources(layerDir);
    if (sources.vendor === undefined && opts.vendor !== undefined) sources.vendor = opts.vendor;
    const prev = sources.sources[src.key];
    const record: SourceRecord = {
      url: src.url,
      ...(src.ref ? { ref: src.ref } : {}),
      commit: repo.commit,
      ...(repo.license ? { license: repo.license } : {}),
      updated: new Date().toISOString().slice(0, 10),
      skills: { ...prev?.skills },
    };
    const result: AddResult = { key: src.key, commit: repo.commit, license: repo.license, added: [], skipped: [] };
    const licFile = readdirSync(repo.dir).find((f) => /^licen[cs]e/i.test(f));

    for (const s of all) {
      if (opts.only?.length && !opts.only.includes(s.name)) continue;
      if (s.error) {
        result.skipped.push({ name: s.name, reason: `inválido: ${s.error}` });
        continue;
      }
      const dest = join(layerDir, "skills", s.name);
      if (existsSync(dest)) {
        const ownedHash = prev?.skills[s.name];
        const pristine = ownedHash !== undefined && treeHash(dest) === ownedHash;
        if (!opts.force && !(opts.updateMode && pristine)) {
          result.skipped.push({
            name: s.name,
            reason: ownedHash === undefined ? "ya existe un skill con ese nombre (usa --force)" : "tiene ediciones locales (usa --force)",
          });
          continue;
        }
        rmSync(dest, { recursive: true, force: true });
      }
      mkdirSync(dest, { recursive: true });
      cpSync(s.dir, dest, { recursive: true, filter: (p) => !p.split(sep).includes(".git") });
      // YAML laxo (Claude lo acepta, el estricto no): se guarda válido para que `sync` no falle.
      if (s.fixed) writeFileSync(join(dest, "SKILL.md"), s.fixed);
      // Conservar la licencia del autor junto al skill.
      if (licFile && !readdirSync(dest).some((f) => /^licen[cs]e/i.test(f))) {
        cpSync(join(repo.dir, licFile), join(dest, "LICENSE.txt"));
      }
      record.skills[s.name] = treeHash(dest);
      result.added.push(s);
    }

    record.skills = Object.fromEntries(Object.entries(record.skills).sort(([a], [b]) => a.localeCompare(b)));
    if (Object.keys(record.skills).length) {
      sources.sources[src.key] = record;
      mkdirSync(layerDir, { recursive: true });
      writeSources(layerDir, sources);
    }
    return result;
  } finally {
    repo.cleanup();
  }
}

/** Lista los skills de un repo sin instalar nada. */
export function listSource(spec: string): { key: string; commit: string; license?: string; skills: DiscoveredSkill[] } {
  const src = parseSource(spec);
  const repo = fetchRepo(src);
  try {
    return { key: src.key, commit: repo.commit, license: repo.license, skills: discoverSkills(repo.dir) };
  } finally {
    repo.cleanup();
  }
}

export function updateSources(layerDir: string, key?: string, force = false): AddResult[] {
  const { sources } = readSources(layerDir);
  const keys = key ? [key] : Object.keys(sources);
  if (key && !sources[key]) throw new HarnessError(`origen no registrado: ${key}`);
  return keys.map((k) => {
    const r = sources[k]!;
    const spec = r.ref ? `${r.url}@${r.ref}` : r.url;
    return addFromSource(layerDir, spec.startsWith("https://github.com/") ? spec.replace(/^https:\/\/github\.com\//, "").replace(/\.git(@|$)/, "$1") : spec, {
      only: Object.keys(r.skills),
      force,
      updateMode: true,
    });
  });
}
