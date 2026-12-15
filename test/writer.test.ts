import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { apply, gitignoreContent, plan } from "../src/core/writer.ts";
import { fixture } from "./helpers.ts";

const actions = (root: string, files: { path: string; content: string }[]) =>
  Object.fromEntries(plan(root, files).map((c) => [c.path, c.action]));

test("ciclo completo: create, unchanged, drift, conflict, delete", () => {
  const root = fixture({ ".arnes/arnes.yaml": "", "AGENTS.md": "mío" });
  const files = [
    { path: "CLAUDE.md", content: "uno" },
    { path: "AGENTS.md", content: "generado" },
  ];

  assert.deepEqual(actions(root, files), { "AGENTS.md": "conflict", "CLAUDE.md": "create" });
  const r = apply(root, plan(root, files));
  assert.deepEqual(r.written, ["CLAUDE.md"]);
  assert.equal(readFileSync(join(root, "AGENTS.md"), "utf8"), "mío", "no pisa archivos ajenos");

  assert.equal(actions(root, files)["CLAUDE.md"], "unchanged");

  writeFileSync(join(root, "CLAUDE.md"), "editado a mano");
  assert.equal(actions(root, files)["CLAUDE.md"], "drift");

  const forced = apply(root, plan(root, files), { force: true });
  assert.deepEqual(forced.written.sort(), ["AGENTS.md", "CLAUDE.md"]);
  assert.equal(forced.backups.length, 2);

  // Deja de generarse CLAUDE.md -> se borra porque nadie lo tocó
  const r2 = apply(root, plan(root, [{ path: "AGENTS.md", content: "generado" }]));
  assert.deepEqual(r2.deleted, ["CLAUDE.md"]);
  assert.equal(existsSync(join(root, "CLAUDE.md")), false);
});

test("bloque gestionado de .gitignore es idempotente", () => {
  const once = gitignoreContent("node_modules/\n", ["CLAUDE.md", ".codex/config.toml"]);
  assert.equal(gitignoreContent(once, ["CLAUDE.md", ".codex/config.toml"]), once);
  assert.match(once, /^node_modules\/\n\n# >>> arnes/);
  assert.equal(gitignoreContent(once, []), "node_modules/\n");
});
