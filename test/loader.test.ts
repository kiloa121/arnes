import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadHarness } from "../src/core/loader.ts";
import { fixture } from "./helpers.ts";

test("hereda perfiles y la capa del repo gana por id", () => {
  const root = fixture({
    "profiles/base/arnes.yaml": [
      "mcp:",
      "  docs: { command: npx, args: [docs-mcp] }",
      "  viejo: { url: https://example.com/mcp }",
      "permissions:",
      "  deny: ['read(.env*)']",
      "  allow: ['bash(git status*)', 'read(.env*)']",
      "hooks:",
      "  - { id: fmt, event: post-tool, matcher: edit, command: npm run fmt }",
    ].join("\n"),
    "profiles/base/rules/estilo.md": "---\nroot: true\n---\nEstilo base",
    "profiles/base/rules/tests.md": "Escribe tests",
    "repo/.arnes/arnes.yaml": [
      "extends: [../../profiles/base]",
      "targets: [claude, codex]",
      "mcp:",
      "  viejo: null",
      "disable: { rules: [tests] }",
      "hooks:",
      "  - { id: fmt, event: post-tool, matcher: edit, command: npm run format }",
    ].join("\n"),
    "repo/.arnes/rules/estilo.md": "Estilo del repo",
  });

  const h = loadHarness(join(root, "repo"));
  assert.deepEqual(h.layers, ["builtin", "profile:base", "repo"]);
  assert.deepEqual(h.targets, ["claude", "codex"]);
  assert.deepEqual(
    h.rules.map((r) => [r.id, r.body, r.from.layer]),
    [["estilo", "Estilo del repo", "repo"]],
  );
  assert.deepEqual(h.mcp.map((s) => s.name), ["docs"]);
  assert.equal(h.hooks.length, 1);
  assert.equal(h.hooks[0]?.command, "npm run format");
  // deny gana sobre allow aunque venga del mismo perfil
  assert.deepEqual(h.permissions.allow, ["bash(git status*)"]);
  assert.deepEqual(h.permissions.deny, ["read(.env*)"]);
});

test("detecta herencia circular", () => {
  const root = fixture({
    "a/arnes.yaml": "extends: [../b]",
    "b/arnes.yaml": "extends: [../a]",
    "repo/.arnes/arnes.yaml": "extends: [../../a]",
  });
  assert.throws(() => loadHarness(join(root, "repo")), /circular/);
});

test("valida el nombre del skill contra su carpeta", () => {
  const root = fixture({
    ".arnes/skills/mi-skill/SKILL.md": "---\nname: otro\ndescription: x\n---\ncuerpo",
  });
  assert.throws(() => loadHarness(root), /debe coincidir/);
});

test("error legible ante config inválida", () => {
  const root = fixture({ ".arnes/arnes.yaml": "targets: [vscode]" });
  assert.throws(() => loadHarness(root), /targets\.0/);
});

test("~/ en el comando y argumentos de un MCP se expande al home (config portable)", () => {
  const root = fixture({
    ".arnes/arnes.yaml": "mcp:\n  nav: { command: ~/bin/nav.exe, args: [mcp, ~/datos, '--x=~/no'] }\n",
  });
  const s = loadHarness(root).mcp[0]!;
  assert.equal(s.command, join(homedir(), "bin/nav.exe"));
  assert.deepEqual(s.args, ["mcp", join(homedir(), "datos"), "--x=~/no"]);
});
