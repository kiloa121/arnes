import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { loadGlobalHarness, removeGlobal, syncGlobal } from "../src/core/global.ts";
import { applyImports, discoverImports, selectImports } from "../src/core/importer.ts";
import { parseFrontmatter, parseFrontmatterLenient } from "../src/core/loader.ts";
import { fixture } from "./helpers.ts";

// YAML "laxo" que Claude Code acepta pero el YAML estricto no (dos puntos sin comillas).
const LAX_SKILL = "---\nname: mia\ndescription: Revisa el diff (rama base: develop) y opina\n---\n\nCuerpo de la skill.\n";

let home = "";
let prevHome: string | undefined;

beforeEach(() => {
  home = fixture({
    ".arnes/arnes.yaml": "version: 1\ntargets: [claude, opencode]\nextends: []\n",
    ".claude/skills/mia/SKILL.md": LAX_SKILL,
    ".claude/skills/mia/ref.md": "referencia\n",
    ".cursor/skills/mia/SKILL.md": LAX_SKILL,
    ".cursor/skills/mia/ref.md": "referencia\n",
    ".claude/skills/synced/abc/pdf/SKILL.md": "---\nname: pdf\ndescription: x\n---\nx\n",
    ".claude/agents/mesa.md":
      "---\nname: mesa\ndescription: Analista de solo lectura\ntools: Read, Grep, Glob, Bash, mcp__db__query, Foo\nmodel: sonnet\n---\n\nEres la mesa.\n",
    ".cursor/rules/proyecto-x.mdc": "---\ndescription: Solo del proyecto X\nglobs: src/**/*.ts\nalwaysApply: false\n---\n\nUsa pnpm.\n",
    ".claude/CLAUDE.md": "# Mis preferencias\n\nTabs, no espacios.\n",
  });
  prevHome = process.env.ARNES_HOME;
  process.env.ARNES_HOME = join(home, ".arnes");
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.ARNES_HOME;
  else process.env.ARNES_HOME = prevHome;
});

const discover = () =>
  discoverImports({
    root: home,
    scope: "user",
    stateDir: join(home, ".arnes"),
    layerDir: join(home, ".arnes"),
    harness: loadGlobalHarness(),
  });

test("parseFrontmatterLenient tolera el YAML laxo de Claude/Cursor", () => {
  assert.throws(() => parseFrontmatter(LAX_SKILL));
  const r = parseFrontmatterLenient(LAX_SKILL);
  assert.equal(r.repaired, true);
  assert.equal(r.data.description, "Revisa el diff (rama base: develop) y opina");
  const folded = parseFrontmatterLenient("---\nname: a\ndescription: >-\n  línea uno: con dos puntos\n  línea dos\nx: [\n---\ncuerpo");
  assert.equal(folded.data.description, "línea uno: con dos puntos línea dos");
});

test("import descubre, agrupa y convierte", () => {
  const cands = discover();
  const byId = Object.fromEntries(cands.map((c) => [c.id, c]));

  assert.equal(byId.mia?.status, "new");
  assert.deepEqual(byId.mia?.origins, ["claude", "cursor"], "misma skill en dos IAs = una sola");
  assert.equal(byId.mia?.repair, true);
  assert.ok(!byId.pdf, "salta carpetas gestionadas por otras apps (synced)");

  assert.equal(byId.mesa?.kind, "agent");
  const agent = parseFrontmatter(byId.mesa!.content!);
  assert.deepEqual(agent.data.tools, ["read", "search", "bash", "mcp"]);
  assert.equal(agent.data.model, "sonnet");
  assert.match(byId.mesa!.note!, /Foo/);

  assert.equal(byId["proyecto-x"]?.status, "optional", "las reglas no se importan por defecto");
  assert.deepEqual(parseFrontmatter(byId["proyecto-x"]!.content!).data, { description: "Solo del proyecto X", root: false, globs: ["src/**/*.ts"] });
  assert.equal(byId["importado-claude"]?.status, "optional");

  const chosen = selectImports(cands, {});
  assert.deepEqual(chosen.map((c) => c.id).sort(), ["mesa", "mia"]);
  assert.deepEqual(selectImports(cands, { only: ["proyecto-x"] }).map((c) => c.id), ["proyecto-x"]);
  assert.deepEqual(selectImports(cands, { skip: ["mia"] }).map((c) => c.id), ["mesa"]);
});

test("import + sync --global: adopta los originales y nunca los borra al desinstalar", () => {
  applyImports(join(home, ".arnes"), selectImports(discover(), {}));
  const imported = readFileSync(join(home, ".arnes/skills/mia/SKILL.md"), "utf8");
  assert.doesNotThrow(() => parseFrontmatter(imported), "la copia importada tiene YAML válido");
  assert.ok(existsSync(join(home, ".arnes/skills/mia/ref.md")));
  assert.ok(existsSync(join(home, ".arnes/agents/mesa.md")));

  const out = syncGlobal();
  const mia = out.changes.find((c) => c.path === ".claude/skills/mia/SKILL.md");
  assert.equal(mia?.action, "adopt", "el original equivale a lo generado: se adopta, no es conflicto");
  // El agente tenía herramientas sin equivalente (Foo, un MCP concreto): la versión de arnes
  // pierde información, así que el original NO se pisa sin --force.
  assert.deepEqual(out.result?.skipped.filter((s) => s.action === "conflict").map((s) => s.path), [".claude/agents/mesa.md"]);
  assert.ok(existsSync(join(home, ".agents/skills/mia/SKILL.md")), "ahora también llega a OpenCode");

  // Volver a importar no duplica: ya está.
  assert.deepEqual(selectImports(discover(), {}), []);

  removeGlobal();
  assert.ok(existsSync(join(home, ".claude/skills/mia/SKILL.md")), "lo que existía antes de arnes se conserva");
  assert.ok(existsSync(join(home, ".claude/skills/mia/ref.md")));
  assert.ok(!existsSync(join(home, ".agents/skills/mia")), "lo que creó arnes se quita");
});
