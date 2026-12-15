// Cerebro: memoria persistente del proyecto, separada por ALCANCE y por TIPO.
//
//   repo     .arnes/brain/           -> solo este proyecto
//     mapa.md                          dónde está cada cosa (lo mantiene la IA)
//     decisiones/AAAA-MM-DD-slug.md    qué se decidió y por qué
//     lecciones/slug.md                errores/no-obvios, con globs de dónde aplican
//     qa.md                            dudas ya respondidas por el usuario
//     progreso.json                    tareas en curso
//   perfil   profiles/<p>/brain/lecciones/  -> lecciones que te sirven en todos los proyectos
//
// La IA nunca carga todo: AGENTS.md lleva un ÍNDICE compacto (una línea por
// nota con su ruta) y abre solo lo que aplica a la tarea.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { parseFrontmatter } from "./loader.ts";
import type { Brain, BrainNote, BrainTask } from "./schema.ts";

export const BRAIN_DIR = "brain";
export const INDEX_LIMITS = { decisions: 25, lessons: 40, globalLessons: 20, mapLines: 60, tasks: 15 };

const asArray = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : undefined;

function readNotes(dir: string, kind: BrainNote["kind"], layer: string, root?: string): BrainNote[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => {
      const file = join(dir, f);
      const { data, body } = parseFrontmatter(readFileSync(file, "utf8"));
      const id = basename(f, ".md");
      const firstLine = body.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim();
      const heading = /^#\s+(.+)$/m.exec(body)?.[1];
      return {
        kind,
        id,
        title: String(data.title ?? heading ?? id),
        summary: data.summary ? String(data.summary) : firstLine,
        globs: asArray(data.globs),
        tags: asArray(data.tags),
        status: data.status ? String(data.status) : kind === "decision" ? "vigente" : undefined,
        scope: data.scope ? String(data.scope) : undefined,
        date: data.date ? String(data.date) : /^(\d{4}-\d{2}-\d{2})/.exec(id)?.[1],
        layer,
        path: root ? relative(root, file).split(sep).join("/") : undefined,
      };
    });
}

export function readTasks(file: string): BrainTask[] {
  if (!existsSync(file)) return [];
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { tasks?: BrainTask[] };
    return Array.isArray(data.tasks) ? data.tasks : [];
  } catch {
    return [];
  }
}

export function loadBrain(
  root: string,
  repoLayerDir: string,
  profileLayers: { dir: string; label: string }[],
  opts: { enabled: boolean; reminder: boolean },
): Brain {
  const dir = join(repoLayerDir, BRAIN_DIR);
  const present = existsSync(dir) && statSync(dir).isDirectory();
  const notes: BrainNote[] = [];
  for (const p of profileLayers) {
    notes.push(...readNotes(join(p.dir, BRAIN_DIR, "lecciones"), "leccion", p.label));
  }
  let map: string | undefined;
  let qaCount = 0;
  let tasks: BrainTask[] = [];
  if (present) {
    notes.push(...readNotes(join(dir, "decisiones"), "decision", "repo", root));
    notes.push(...readNotes(join(dir, "lecciones"), "leccion", "repo", root));
    const mapFile = join(dir, "mapa.md");
    if (existsSync(mapFile)) map = parseFrontmatter(readFileSync(mapFile, "utf8")).body.replace(/<!--[\s\S]*?-->/g, "").trim();
    const qa = join(dir, "qa.md");
    if (existsSync(qa)) {
      const text = readFileSync(qa, "utf8").replace(/<!--[\s\S]*?-->/g, "");
      qaCount = (text.match(/^##\s+/gm) ?? []).length;
    }
    tasks = readTasks(join(dir, "progreso.json"));
  }
  return { ...opts, present, map, notes, qaCount, tasks };
}

function more(n: number, where: string): string {
  return n > 0 ? `- … y ${n} más en \`${where}\`` : "";
}

/** Sección "Cerebro" de AGENTS.md: mapa + índices. Vacía si no hay cerebro. */
export function renderBrainIndex(b: Brain): string {
  if (!b.enabled) return "";
  const global = b.notes.filter((n) => n.layer !== "repo");
  if (!b.present && !global.length) return "";
  const out: string[] = [];

  if (b.present) {
    out.push(
      "## Cerebro del proyecto",
      "",
      "Memoria compartida por todas las IAs en `.arnes/brain/`. **No la cargues entera:** usa este índice y abre " +
        "solo lo que aplique a tu tarea. Registra lo nuevo con el skill `cerebro` (decisiones, lecciones, " +
        "dudas resueltas, progreso y cambios del mapa) antes de dar una tarea por terminada.",
    );

    if (b.map) {
      const lines = b.map.split("\n");
      out.push("", "### Mapa del código", "", ...lines.slice(0, INDEX_LIMITS.mapLines));
      if (lines.length > INDEX_LIMITS.mapLines) out.push("", `(continúa en \`.arnes/brain/mapa.md\`)`);
    }

    const active = b.tasks.filter((t) => t.status !== "done");
    if (active.length) {
      out.push("", "### En curso", "");
      for (const t of active.slice(0, INDEX_LIMITS.tasks)) {
        out.push(`- [${t.status}] ${t.title}${t.notes ? ` — ${t.notes}` : ""}`);
      }
      const rest = more(active.length - INDEX_LIMITS.tasks, ".arnes/brain/progreso.json");
      if (rest) out.push(rest);
    }

    const decisions = b.notes
      .filter((n) => n.layer === "repo" && n.kind === "decision" && n.status !== "reemplazada")
      .sort((a, b2) => (b2.date ?? b2.id).localeCompare(a.date ?? a.id));
    if (decisions.length) {
      out.push("", "### Decisiones vigentes", "");
      for (const d of decisions.slice(0, INDEX_LIMITS.decisions)) {
        out.push(`- ${d.date ? d.date + " " : ""}${d.title} → \`${d.path}\``);
      }
      const rest = more(decisions.length - INDEX_LIMITS.decisions, ".arnes/brain/decisiones/");
      if (rest) out.push(rest);
    }

    const lessons = b.notes.filter((n) => n.layer === "repo" && n.kind === "leccion");
    if (lessons.length) {
      out.push("", "### Lecciones (léelas si tocas esas rutas)", "");
      for (const l of lessons.slice(0, INDEX_LIMITS.lessons)) {
        const where = l.globs?.length ? `[${l.globs.join(", ")}] ` : "";
        out.push(`- ${where}${l.title} → \`${l.path}\``);
      }
      const rest = more(lessons.length - INDEX_LIMITS.lessons, ".arnes/brain/lecciones/");
      if (rest) out.push(rest);
    }

    out.push(
      "",
      `### Dudas resueltas`,
      "",
      b.qaCount
        ? `\`.arnes/brain/qa.md\` tiene ${b.qaCount} respuesta(s) del usuario: búscalas antes de preguntar algo.`
        : "`.arnes/brain/qa.md` (vacío): cuando el usuario responda una duda relevante, regístrala ahí.",
    );
  }

  if (global.length) {
    out.push("", "### Lecciones generales (de todos tus proyectos)", "");
    for (const l of global.slice(0, INDEX_LIMITS.globalLessons)) {
      out.push(`- ${l.title}${l.summary && l.summary !== l.title ? `: ${l.summary}` : ""}`);
    }
  }
  return out.join("\n");
}

// ---------- lint ----------

export interface BrainIssue {
  level: "error" | "aviso";
  where: string;
  message: string;
}

export function lintBrain(root: string, b: Brain): BrainIssue[] {
  const issues: BrainIssue[] = [];
  const repoNotes = b.notes.filter((n) => n.layer === "repo");
  const seen = new Map<string, string>();
  for (const n of repoNotes) {
    const key = `${n.kind}:${n.title.toLowerCase().trim()}`;
    if (seen.has(key)) issues.push({ level: "aviso", where: n.path!, message: `título duplicado con ${seen.get(key)}: fusiónalas` });
    seen.set(key, n.path!);
    if (n.kind === "decision" && !["vigente", "reemplazada", "propuesta"].includes(n.status ?? "")) {
      issues.push({ level: "aviso", where: n.path!, message: `status "${n.status}" no válido (vigente | reemplazada | propuesta)` });
    }
    if (n.kind === "leccion" && n.scope === "global") {
      issues.push({ level: "aviso", where: n.path!, message: "lección global: muévela a tu perfil con `arnes brain promote`" });
    }
  }
  if (b.map) {
    for (const m of b.map.matchAll(/`([^`\s]+\/?)`/g)) {
      const p = m[1]!.replace(/\*.*$/, "");
      if (!p || /[<>{}$]/.test(p) || !/[/.]/.test(p)) continue;
      if (!existsSync(join(root, p))) {
        issues.push({ level: "aviso", where: ".arnes/brain/mapa.md", message: `la ruta \`${m[1]}\` ya no existe: actualiza el mapa` });
      }
    }
  }
  const month = 30 * 24 * 3600 * 1000;
  for (const t of b.tasks) {
    if (t.status === "done" && t.updated && Date.now() - Date.parse(t.updated) > month) {
      issues.push({ level: "aviso", where: ".arnes/brain/progreso.json", message: `tarea terminada hace más de 30 días: "${t.title}" (bórrala)` });
    }
  }
  return issues;
}
