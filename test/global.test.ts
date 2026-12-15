import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { parse as parseToml } from "smol-toml";
import { buildGlobal, globalHealth, removeGlobal, syncGlobal } from "../src/core/global.ts";
import { execFileSync } from "node:child_process";
import { findRepoRoot } from "../src/core/loader.ts";
import { mergePatch, unmergePatch, withBlock } from "../src/core/writer.ts";
import { fixture } from "./helpers.ts";

const USER_SETTINGS = {
  model: "opus",
  hooks: {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "orca-hook pre" }] }],
    Stop: [{ hooks: [{ type: "command", command: "orca-hook stop" }] }],
  },
  permissions: { allow: ["Bash(git status)"] },
};
const USER_MD = "# Mis notas\n\nPrefiero pnpm.\n";
const USER_TOML = 'model = "gpt-5"\n\n[profiles.rapido]\nmodel = "mini"\n';

let home = "";
let prevHome: string | undefined;

beforeEach(() => {
  home = fixture({
    ".arnes/arnes.yaml":
      "version: 1\ntargets: [claude, codex, opencode]\nextends: []\nmcp:\n  docs:\n    url: https://example.com/mcp\n",
    ".arnes/rules/estilo.md": "---\nroot: true\n---\nResponde corto.\n",
    ".arnes/skills/saludo/SKILL.md": "---\nname: saludo\ndescription: Saluda\n---\nHola.\n",
    ".claude/settings.json": JSON.stringify(USER_SETTINGS, null, 4),
    ".claude/CLAUDE.md": USER_MD,
    ".codex/config.toml": USER_TOML,
  });
  prevHome = process.env.ARNES_HOME;
  process.env.ARNES_HOME = join(home, ".arnes");
});

afterEach(() => {
  if (prevHome === undefined) delete process.env.ARNES_HOME;
  else process.env.ARNES_HOME = prevHome;
});

const read = (p: string) => readFileSync(join(home, p), "utf8");
const readJson = (p: string) => JSON.parse(read(p));

test("global: fusiona sin pisar la config del usuario", () => {
  const out = syncGlobal();
  assert.equal(out.result?.skipped.length, 0);

  const settings = readJson(".claude/settings.json");
  assert.equal(settings.model, "opus");
  assert.ok(settings.permissions.allow.includes("Bash(git status)"));
  const pre = JSON.stringify(settings.hooks.PreToolUse);
  assert.match(pre, /orca-hook pre/, "conserva los hooks del usuario");
  assert.match(pre, /\.arnes\/hooks\/arnes-guardian\.mjs\\" claude/, "añade el guardián con ruta absoluta");
  assert.doesNotMatch(pre, /CLAUDE_PROJECT_DIR/);
  assert.match(JSON.stringify(settings.hooks.Stop), /orca-hook stop/);

  const md = read(".claude/CLAUDE.md");
  assert.ok(md.startsWith(USER_MD.trim()), "el texto del usuario queda arriba");
  assert.match(md, /<!-- >>> arnes[\s\S]*Responde corto\.[\s\S]*<!-- <<< arnes <<< -->/);

  const toml = parseToml(read(".codex/config.toml")) as any;
  assert.equal(toml.model, "gpt-5");
  assert.equal(toml.profiles.rapido.model, "mini");
  assert.ok(toml.mcp_servers.docs, "añade el MCP de arnes");
  assert.ok(readJson(".claude.json").mcpServers.docs, "MCP de usuario de Claude");

  assert.ok(existsSync(join(home, ".claude/skills/saludo/SKILL.md")));
  assert.ok(existsSync(join(home, ".agents/skills/saludo/SKILL.md")), "skills de Codex/OpenCode");
  assert.ok(existsSync(join(home, ".config/opencode/plugins/arnes-guardian.js")));
  assert.match(read(".config/opencode/AGENTS.md"), /Responde corto/);
  assert.ok(existsSync(join(home, ".arnes/hooks/arnes-guardian.mjs")));
  assert.ok(!existsSync(join(home, "CLAUDE.md")) && !existsSync(join(home, "AGENTS.md")), "nada en la raíz del home");
  assert.ok(!existsSync(join(home, ".claude/skills/cerebro")), "el cerebro es por proyecto");
  assert.ok(out.result!.backups.length === 3, "copia antes de tocar archivos del usuario");
});

test("global: idempotente y sin reescribir por formato", () => {
  syncGlobal();
  const second = syncGlobal();
  const pending = second.changes.filter((c) => c.action !== "unchanged");
  assert.deepEqual(pending, []);
  assert.equal(second.result?.backups.length, 0);
});

test("global: quitar un agente y desinstalar restauran lo del usuario", () => {
  syncGlobal();
  writeFileSync(join(home, ".arnes/arnes.yaml"), "version: 1\ntargets: [claude]\nextends: []\n");
  syncGlobal();
  assert.deepEqual(parseToml(read(".codex/config.toml")), parseToml(USER_TOML), "solo queda lo del usuario");
  assert.ok(!existsSync(join(home, ".codex/AGENTS.md")), "archivo creado por arnes y vacío: se borra");
  assert.ok(!existsSync(join(home, ".config/opencode/opencode.json")));

  // El usuario edita su settings.json entre medias: se respeta.
  const s = readJson(".claude/settings.json");
  s.theme = "dark";
  writeFileSync(join(home, ".claude/settings.json"), JSON.stringify(s));

  removeGlobal();
  assert.deepEqual(readJson(".claude/settings.json"), { ...USER_SETTINGS, theme: "dark" });
  assert.equal(read(".claude/CLAUDE.md"), USER_MD);
  assert.ok(!existsSync(join(home, ".claude/skills/saludo")));
  assert.ok(!existsSync(join(home, ".arnes/hooks/arnes-guardian.mjs")));
  assert.equal(removeGlobal({ dryRun: true }).changes.length, 0);
});

test("global: un JSON ilegible no se toca", () => {
  mkdirSync(join(home, ".config/opencode"), { recursive: true });
  writeFileSync(join(home, ".config/opencode/opencode.json"), "{ // comentario\n}");
  const out = syncGlobal();
  const c = out.changes.find((x) => x.path === ".config/opencode/opencode.json");
  assert.equal(c?.action, "conflict");
  assert.equal(read(".config/opencode/opencode.json"), "{ // comentario\n}");
});

test("global: notas de fidelidad para lo que no tiene equivalente", () => {
  writeFileSync(join(home, ".arnes/arnes.yaml"), "version: 1\ntargets: [cursor]\nextends: []\n");
  const b = buildGlobal();
  assert.ok(b.notes.some((n) => n.target === "cursor" && n.fidelity === "skipped" && /AGENTS\.md/.test(n.item)));
  assert.ok(b.files.every((f) => !f.path.startsWith(".cursor/rules/")));
});

test("findRepoRoot no confunde ~/.arnes con un repo", () => {
  mkdirSync(join(home, "proyectos/x"), { recursive: true });
  assert.equal(findRepoRoot(join(home, "proyectos/x")), undefined);
  mkdirSync(join(home, "proyectos/.arnes"));
  assert.equal(findRepoRoot(join(home, "proyectos/x")), join(home, "proyectos"));
});

test("mergePatch / unmergePatch son inversos sobre lo del usuario", () => {
  const user = { a: 1, list: [1, 2], nested: { keep: true } };
  const patch = { b: 2, list: [2, 3], nested: { ours: "x" } };
  const merged = mergePatch(user, patch);
  assert.deepEqual(merged, { a: 1, b: 2, list: [1, 2, 3], nested: { keep: true, ours: "x" } });
  // El 2 lo tenía el usuario y también el parche: al quitar, se va (limitación conocida y aceptable).
  assert.deepEqual(unmergePatch(merged, patch), { a: 1, list: [1], nested: { keep: true } });
});

test("withBlock reemplaza en su sitio y se quita limpio", () => {
  const once = withBlock("arriba\n", "uno");
  const twice = withBlock(once + "\nabajo\n", "dos");
  assert.match(twice, /^arriba\n\n<!-- >>> arnes[^\n]*\ndos\n<!-- <<< arnes <<< -->\n\nabajo\n$/);
  assert.equal(withBlock(twice, null), "arriba\n\nabajo\n");
  assert.equal(withBlock(withBlock("", "x"), null), "");
});

test("las copias de seguridad van a ~/.arnes/.state", () => {
  const out = syncGlobal();
  assert.ok(out.result!.backups.every((b) => b.startsWith(join(home, ".arnes", ".state", "backups"))));
  const stamp = readdirSync(join(home, ".arnes/.state/backups"))[0]!;
  const saved = readFileSync(join(home, ".arnes/.state/backups", stamp, ".claude/settings.json"), "utf8");
  assert.deepEqual(JSON.parse(saved), USER_SETTINGS);
});

test("globalHealth avisa si falta sincronizar, hay cambios sin subir o el remoto va por delante", () => {
  assert.ok(globalHealth().pending.length > 0, "aún no se sincronizó");
  assert.equal(globalHealth().git, undefined, "~/.arnes sin git");

  const cfg = join(home, ".arnes");
  const remote = join(home, "remoto.git");
  const git = (cwd: string, ...a: string[]) =>
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, stdio: "ignore" });
  git(home, "init", "-q", "--bare", "-b", "main", remote);
  git(cfg, "init", "-q", "-b", "main");
  git(cfg, "add", ".");
  git(cfg, "commit", "-qm", "init");
  git(cfg, "remote", "add", "origin", remote);
  git(cfg, "push", "-qu", "origin", "main");
  syncGlobal();
  writeFileSync(join(cfg, ".gitignore"), ".state/\ngenerated.json\nhooks/\n");
  git(cfg, "add", ".");
  git(cfg, "commit", "-qm", "ignore");

  let h = globalHealth();
  assert.deepEqual(h.pending, []);
  assert.deepEqual(h.git, { dirty: [], behind: 0, ahead: 1, offline: false });

  // Otra máquina sube un cambio y aquí se edita algo sin commitear.
  const other = join(home, "otra");
  git(home, "clone", "-q", remote, other);
  writeFileSync(join(other, "nota.md"), "x");
  git(other, "add", ".");
  git(other, "commit", "-qm", "desde otra máquina");
  git(other, "push", "-q");
  writeFileSync(join(cfg, "rules/estilo.md"), "---\nroot: true\n---\nMás corto.\n");

  h = globalHealth({ fetch: true });
  assert.equal(h.git?.behind, 1);
  assert.deepEqual(h.git?.dirty, ["rules/estilo.md"]);
  assert.ok(h.pending.length > 0, "la regla cambió y falta sincronizar");
});
