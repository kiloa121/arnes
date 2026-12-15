// Avisos de "presupuesto de contexto" basados en buenas prácticas:
// archivo raíz corto (~100–200 líneas, un mapa hacia docs), descripciones
// de skills breves y cuerpos de skill < ~500 líneas (progressive disclosure).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedHarness } from "./schema.ts";
import type { GeneratedFile } from "./types.ts";

/** Aproximación barata: ~4 caracteres por token. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

export const LIMITS = {
  rootFileTokens: 2500,
  skillDescriptionChars: 300,
  skillBodyLines: 500,
  agentDescriptionChars: 400,
};

const ROOT_FILES = new Set(["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".github/copilot-instructions.md"]);

export function budgetWarnings(h: ResolvedHarness, files: GeneratedFile[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!ROOT_FILES.has(f.path) || typeof f.content !== "string") continue;
    const t = estimateTokens(f.content);
    if (t > LIMITS.rootFileTokens) {
      out.push(
        `${f.path} ≈ ${t} tokens (> ${LIMITS.rootFileTokens}). Se carga en cada sesión: ` +
          `muévelo a skills, reglas con globs o docs/ enlazados.`,
      );
    }
  }
  for (const s of h.skills) {
    if (s.description.length > LIMITS.skillDescriptionChars) {
      out.push(`skill ${s.id}: descripción de ${s.description.length} caracteres; resume en < ${LIMITS.skillDescriptionChars}.`);
    }
    const lines = readFileSync(join(s.dir, "SKILL.md"), "utf8").split("\n").length;
    if (lines > LIMITS.skillBodyLines) {
      out.push(`skill ${s.id}: SKILL.md con ${lines} líneas; pasa detalle a references/.`);
    }
  }
  for (const a of h.agents) {
    if (a.description.length > LIMITS.agentDescriptionChars) {
      out.push(`agente ${a.id}: descripción larga (${a.description.length} caracteres).`);
    }
  }
  return out;
}
