import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { parse as parseToml } from "smol-toml";
import { claudeMatcher, claudePermission } from "../src/adapters/claude.ts";
import { opencodeRule } from "../src/adapters/opencode.ts";
import { build, sync } from "../src/core/engine.ts";
import { fixture } from "./helpers.ts";

const EXAMPLE = resolve(import.meta.dirname, "../examples/basico");

function demo(): string {
  const dir = mkdtempSync(join(tmpdir(), "arnes-demo-"));
  cpSync(EXAMPLE, dir, { recursive: true });
  return dir;
}

const text = (files: { path: string; content: string | Uint8Array }[], path: string): string => {
  const f = files.find((x) => x.path === path);
  assert.ok(f, `falta ${path}`);
  return String(f.content);
};

test("el ejemplo genera la config nativa esperada para los 6 agentes", () => {
  const { files } = build(demo());
  const paths = files.map((f) => f.path);
  for (const p of [
    "AGENTS.md",
    "CLAUDE.md",
    ".claude/settings.json",
    ".claude/rules/api.md",
    ".claude/skills/revisar-pr/SKILL.md",
    ".agents/skills/revisar-pr/references/checklist.md",
    ".agents/skills/nuevo-endpoint/SKILL.md",
    ".codex/agents/explorador.toml",
    ".codex/config.toml",
    "opencode.json",
    ".opencode/agents/explorador.md",
    ".cursor/rules/api.mdc",
    ".cursor/mcp.json",
    ".agents/mcp_config.json",
    ".github/instructions/api.instructions.md",
    ".github/agents/explorador.agent.md",
    ".mcp.json",
  ]) {
    assert.ok(paths.includes(p), `falta ${p}`);
  }

  assert.match(text(files, "CLAUDE.md"), /^@AGENTS\.md$/m);
  assert.match(text(files, "AGENTS.md"), /lee `\.arnes\/rules\/api\.md`/);

  const codexAgent = parseToml(text(files, ".codex/agents/explorador.toml"));
  assert.equal(codexAgent.model, "gpt-5.5-mini");

  const codexCfg = JSON.parse(JSON.stringify(parseToml(text(files, ".codex/config.toml")))) as any;
  assert.deepEqual(codexCfg.mcp_servers.context7.env_http_headers, { CONTEXT7_API_KEY: "CONTEXT7_API_KEY" });

  const oc = JSON.parse(text(files, "opencode.json"));
  assert.deepEqual(oc.mcp.servers.filesystem.command.slice(0, 2), ["npx", "-y"]);
  assert.equal(oc.mcp.servers.context7.headers.CONTEXT7_API_KEY, "{env:CONTEXT7_API_KEY}");
  assert.equal(oc.permissions.at(-1).effect, "deny", "deny va al final (última coincidencia gana)");

  const cursorMcp = JSON.parse(text(files, ".cursor/mcp.json"));
  assert.equal(cursorMcp.mcpServers.context7.headers.CONTEXT7_API_KEY, "${env:CONTEXT7_API_KEY}");

  const agy = JSON.parse(text(files, ".agents/mcp_config.json"));
  assert.equal(agy.mcpServers.context7.serverUrl, "https://mcp.context7.com/mcp");

  const cursorHooks = JSON.parse(text(files, ".cursor/hooks.json"));
  assert.ok(cursorHooks.hooks.afterFileEdit, "post-tool+edit -> afterFileEdit");
  assert.ok(cursorHooks.hooks.beforeShellExecution, "pre-tool+bash -> beforeShellExecution");
});

test("sync es idempotente y detecta ediciones manuales", () => {
  const dir = demo();
  sync(dir);
  const again = sync(dir, { dryRun: true });
  assert.ok(again.changes.every((c) => c.action === "unchanged"), "segunda pasada sin cambios");

  writeFileSync(join(dir, "AGENTS.md"), "editado a mano\n");
  const drift = sync(dir);
  assert.deepEqual(
    drift.result?.skipped.map((s) => [s.path, s.action]),
    [["AGENTS.md", "drift"]],
  );
  assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), "editado a mano\n");

  sync(dir, { force: true });
  assert.ok(sync(dir, { dryRun: true }).changes.every((c) => c.action === "unchanged"));
});

test("limitar targets no borra archivos de otros agentes", () => {
  const dir = demo();
  sync(dir);
  const partial = sync(dir, { only: ["claude"], dryRun: true });
  assert.ok(!partial.changes.some((c) => c.action === "delete"));
});

test("overrides se fusionan en JSON y TOML generados", () => {
  const root = fixture({
    ".arnes/arnes.yaml": [
      "targets: [claude, codex]",
      "mcp: { x: { command: foo } }",
      "overrides:",
      "  .claude/settings.json: { model: opus }",
      "  .codex/config.toml: { sandbox_mode: workspace-write, mcp_servers: { x: { startup_timeout_sec: 30 } } }",
    ].join("\n"),
  });
  const { files } = build(root);
  assert.equal(JSON.parse(text(files, ".claude/settings.json")).model, "opus");
  const cfg = JSON.parse(JSON.stringify(parseToml(text(files, ".codex/config.toml")))) as any;
  assert.equal(cfg.sandbox_mode, "workspace-write");
  assert.deepEqual(cfg.mcp_servers.x, { command: "foo", startup_timeout_sec: 30 });
});

test("traducción de permisos y matchers", () => {
  assert.equal(claudePermission("bash(git status*)"), "Bash(git status*)");
  assert.equal(claudePermission("read(.env*)"), "Read(.env*)");
  assert.equal(claudePermission("web(github.com)"), "WebFetch(domain:github.com)");
  assert.equal(claudePermission("mcp(github)"), "mcp__github");
  assert.equal(claudeMatcher("edit|bash"), "Edit|Write|NotebookEdit|Bash");
  assert.equal(claudeMatcher("mcp__github__.*"), "mcp__github__.*");
  assert.deepEqual(opencodeRule("bash(npm *)", "allow"), { action: "shell", resource: "npm *", effect: "allow" });
});

test("dos agentes no pueden generar contenido distinto en el mismo archivo", () => {
  // Una regla raíz solo para claude no debe cambiar AGENTS.md (va a CLAUDE.md).
  const root = fixture({
    ".arnes/arnes.yaml": "targets: [claude, codex]",
    ".arnes/rules/base.md": "Base",
    ".arnes/rules/solo-claude.md": "---\ntargets: [claude]\n---\nSolo Claude",
  });
  const { files } = build(root);
  assert.match(text(files, "CLAUDE.md"), /Solo Claude/);
});
