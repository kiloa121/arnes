import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { lintBrain } from "../src/core/brain.ts";
import { build, sync } from "../src/core/engine.ts";
import { HarnessError, loadHarness } from "../src/core/loader.ts";
import { fixture } from "./helpers.ts";

const TEMPLATES = resolve(import.meta.dirname, "../templates");
// El hook ejecuta `arnes sync` de verdad: con ARNES_HOME aislado no toca el ~/.arnes del usuario.
const HOOK_ENV = { ...process.env, ARNES_HOME: fixture({}) };

function repoWithBrain(extra: Record<string, string> = {}): string {
  const root = fixture({
    ".arnes/arnes.yaml": "targets: [claude, codex, opencode]",
    ".arnes/rules/base.md": "# Proyecto",
    "src/api/index.ts": "",
    ...extra,
  });
  cpSync(join(TEMPLATES, "brain"), join(root, ".arnes/brain"), { recursive: true, force: false });
  return root;
}

test("el índice del cerebro entra en AGENTS.md con rutas a cada nota", () => {
  const root = repoWithBrain({
    ".arnes/brain/mapa.md": "- `src/api/` — endpoints",
    ".arnes/brain/decisiones/2026-12-01-zod.md": "---\ntitle: Usar zod\n---\nx",
    ".arnes/brain/decisiones/2026-11-01-joi.md": "---\ntitle: Usar joi\nstatus: reemplazada\n---\nx",
    ".arnes/brain/lecciones/redis.md": "---\ntitle: Tests necesitan Redis\nglobs: [\"test/**\"]\n---\nx",
    ".arnes/brain/progreso.json": JSON.stringify({
      tasks: [
        { id: "a", title: "Exportar PDF", status: "in_progress" },
        { id: "b", title: "Vieja", status: "done" },
      ],
    }),
    "profiles/p/brain/lecciones/commits.md": "---\ntitle: Commits pequeños\nsummary: uno por cambio lógico\n---\n",
  });
  writeFileSync(join(root, ".arnes/arnes.yaml"), "targets: [claude, codex]\nextends: [../profiles/p]");
  const { files } = build(root);
  const agents = String(files.find((f) => f.path === "AGENTS.md")!.content);

  assert.match(agents, /## Cerebro del proyecto/);
  assert.match(agents, /- `src\/api\/` — endpoints/);
  assert.match(agents, /2026-12-01 Usar zod → `\.arnes\/brain\/decisiones\/2026-12-01-zod\.md`/);
  assert.doesNotMatch(agents, /Usar joi/, "las reemplazadas no salen");
  assert.match(agents, /\[test\/\*\*\] Tests necesitan Redis/);
  assert.match(agents, /\[in_progress\] Exportar PDF/);
  assert.doesNotMatch(agents, /Vieja/);
  assert.match(agents, /Commits pequeños: uno por cambio lógico/);

  // Skill cerebro integrado + hooks del cerebro y del guardián
  const paths = files.map((f) => f.path);
  assert.ok(paths.includes(".claude/skills/cerebro/SKILL.md"));
  assert.ok(paths.includes(".agents/skills/cerebro/SKILL.md"));
  assert.ok(paths.includes(".agents/hooks/arnes-brain.mjs"));
  assert.ok(paths.includes(".agents/hooks/arnes-guardian.mjs"));
  const settings = JSON.parse(String(files.find((f) => f.path === ".claude/settings.json")!.content));
  assert.match(settings.hooks.Stop[0].hooks[0].command, /CLAUDE_PROJECT_DIR.*arnes-brain\.mjs stop claude/);
  assert.match(settings.hooks.PreToolUse[0].hooks[0].command, /arnes-guardian\.mjs claude/);
});

test("sin cerebro no hay sección ni hooks del cerebro; brain.enabled=false quita el skill", () => {
  const root = fixture({ ".arnes/arnes.yaml": "targets: [claude]\nbrain: { enabled: false }" });
  const { files } = build(root);
  assert.doesNotMatch(String(files.find((f) => f.path === "AGENTS.md")!.content), /Cerebro/);
  assert.ok(!files.some((f) => f.path.includes("cerebro") || f.path.includes("arnes-brain")));
});

test("lint detecta rutas del mapa que no existen, duplicados y lecciones globales", () => {
  const root = repoWithBrain({
    ".arnes/brain/mapa.md": "- `src/api/` — ok\n- `src/viejo/` — ya no existe",
    ".arnes/brain/lecciones/a.md": "---\ntitle: Igual\n---\n",
    ".arnes/brain/lecciones/b.md": "---\ntitle: Igual\nscope: global\n---\n",
  });
  const msgs = lintBrain(root, loadHarness(root).brain).map((i) => i.message);
  assert.ok(msgs.some((m) => m.includes("src/viejo/")));
  assert.ok(!msgs.some((m) => m.includes("`src/api/`")));
  assert.ok(msgs.some((m) => m.includes("duplicado")));
  assert.ok(msgs.some((m) => m.includes("promote")));
});

test("hook stop: recuerda una vez si hubo código sin registrar", () => {
  const root = repoWithBrain();
  sync(root);
  const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  const hook = (payload = {}) =>
    spawnSync(process.execPath, [join(root, ".agents/hooks/arnes-brain.mjs"), "stop", "claude"], {
      cwd: root,
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: HOOK_ENV,
    });

  assert.equal(hook().status, 0, "sin cambios no molesta");
  writeFileSync(join(root, "src/api/index.ts"), "export const x = 1;");
  const first = hook();
  assert.equal(first.status, 2);
  assert.match(first.stderr, /skill `cerebro`/);
  assert.equal(hook().status, 0, "no repite el recordatorio para los mismos cambios");
  assert.equal(hook({ stop_hook_active: true }).status, 0);

  writeFileSync(join(root, "src/api/otro.ts"), "x");
  writeFileSync(join(root, ".arnes/brain/qa.md"), readFileSync(join(root, ".arnes/brain/qa.md"), "utf8") + "\n## P: x\nR: y\n");
  assert.equal(hook().status, 0, "si el cerebro se tocó, no recuerda");
});

test("hook con marca de sesión: funciona aunque .arnes/ no esté commiteado", async () => {
  const root = repoWithBrain();
  sync(root);
  execFileSync("git", ["-C", root, "init", "-q"], { stdio: "ignore" }); // nada commiteado
  const run = (event: string, payload = {}) =>
    spawnSync(process.execPath, [join(root, ".agents/hooks/arnes-brain.mjs"), event, "claude"], {
      cwd: root,
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: HOOK_ENV,
    });

  assert.equal(run("session-start").status, 0);
  assert.equal(run("stop").status, 0, "sin cambios en la sesión no recuerda");
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(root, "src/api/index.ts"), "export const y = 2;");
  const r = run("stop");
  assert.equal(r.status, 2, "cambio de código en la sesión sin registrar -> recuerda");

  // Nueva sesión: registra en el cerebro y ya no recuerda
  run("session-start");
  await new Promise((r) => setTimeout(r, 20));
  writeFileSync(join(root, "src/api/nuevo.ts"), "x");
  writeFileSync(join(root, ".arnes/brain/lecciones/x.md"), "---\ntitle: X\n---\n");
  assert.equal(run("stop").status, 0);
});

test("cerebro: una nota con YAML mal escrito da un error legible con su archivo", () => {
  const root = fixture({
    ".arnes/arnes.yaml": "extends: []\n",
    ".arnes/brain/lecciones/mala.md": "---\ntitle: git merge falla en CI: sin identidad\nsummary: x\n---\n",
  });
  assert.throws(() => loadHarness(root), (e: Error) => e instanceof HarnessError && /lecciones[\\/]mala\.md: YAML inválido/.test(e.message));
});
