import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sync } from "../src/core/engine.ts";
import { codeArea, newWeedHits, scanWeeds, weedTask } from "../src/core/jardin.ts";
import { HarnessError, loadHarness } from "../src/core/loader.ts";
// @ts-ignore: runtime en JS puro
import { weedApplies } from "../src/guardian/runtime.mjs";
import { arrancar } from "../src/core/jardin.ts";
import { jardin, jardinView } from "../src/ui/api.ts";
import { fixture } from "./helpers.ts";

const WEED = [
  "---",
  "title: Nada de console.log en servicios",
  'pattern: "console\\\\.log\\\\("',
  'globs: ["src/**/*.ts"]',
  "fix: Usa el logger del proyecto (this.logger.info).",
  "---",
  "Ensucia la salida en producción y filtra datos.",
].join("\n");

function repo(extra: Record<string, string> = {}): string {
  const root = fixture({
    ".arnes/arnes.yaml": "targets: [claude, copilot, codex]\nextends: []\n",
    ".arnes/jardin/console-log.md": WEED,
    "src/api/users.ts": "export const a = 1;\nconsole.log(a);\n",
    "src/api/ok.ts": "this.logger.info('x');\n",
    "scripts/dev.js": "console.log('aquí sí vale');\n",
    ...extra,
  });
  execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

test("jardín: carga la mala hierba y valida la regex", () => {
  const h = loadHarness(repo());
  assert.deepEqual(h.weeds.map((w) => [w.id, w.pattern, w.globs]), [["console-log", "console\\.log\\(", ["src/**/*.ts"]]]);
  const bad = fixture({ ".arnes/arnes.yaml": "extends: []\n", ".arnes/jardin/x.md": "---\ntitle: x\npattern: \"(\"\nfix: y\n---\n" });
  assert.throws(() => loadHarness(bad), /expresión regular inválida/);
});

test("jardín: busca en todo el repo respetando globs y sin contar .arnes ni lo generado", () => {
  const root = repo();
  sync(root);
  const hits = scanWeeds(root, loadHarness(root).weeds);
  assert.deepEqual(hits.map((x) => `${x.file}:${x.line}`), ["src/api/users.ts:2"]);
  const task = weedTask(loadHarness(root).weeds[0]!, hits);
  assert.match(task, /src\/api\/users\.ts:2/);
  assert.match(task, /Forma correcta: Usa el logger/);
});

test("jardín: las IAs lo ven en sus instrucciones y el guardián bloquea escribirlo", () => {
  const root = repo();
  sync(root);
  assert.match(readFileSync(join(root, "AGENTS.md"), "utf8"), /Nada de console\.log en servicios.*Usa el logger/);
  assert.match(readFileSync(join(root, ".claude/settings.json"), "utf8"), /Edit\|Write/);

  const guard = (agent: string, payload: unknown) =>
    spawnSync(process.execPath, [join(root, ".agents/hooks/arnes-guardian.mjs"), agent], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: { ...process.env, ARNES_ACTIVIDAD: join(root, ".actividad") }, // no ensuciar la del usuario
    });

  // Claude: Write y Edit.
  let r = guard("claude", { tool_name: "Write", tool_input: { file_path: "src/api/x.ts", content: "let a;\nconsole.log(a)\n" } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /jardín de arnes \(console-log\).*\n.*src\/api\/x\.ts[\s\S]*Forma correcta: Usa el logger/);
  r = guard("claude", { tool_name: "Edit", tool_input: { file_path: "src/a.ts", old_string: "console.log(1)", new_string: "this.logger.info(1)" } });
  assert.equal(r.status, 0, "quitar la mala hierba sí se permite");
  r = guard("claude", { tool_name: "Write", tool_input: { file_path: "scripts/dev.ts", content: "console.log(1)" } });
  assert.equal(r.status, 0, "fuera de sus globs no aplica");

  // Copilot: toolArgs como JSON en texto.
  r = guard("copilot", { toolName: "edit", toolArgs: JSON.stringify({ path: "src/b.ts", new_str: "console.log(2)" }) });
  assert.match(r.stdout, /"permissionDecision":"deny"/);

  // Codex: parche.
  const patch = "*** Begin Patch\n*** Add File: src/c.ts\n+const x = 1;\n+console.log(x);\n*** End Patch";
  r = guard("codex", { tool_name: "apply_patch", tool_input: { command: ["apply_patch", patch] } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /src\/c\.ts/);
});

test("jardín: exclude deja fuera archivos aunque casen los globs", () => {
  const weed = WEED.replace('globs: ["src/**/*.ts"]', 'globs: ["**/*.ts"]\nexclude: ["test/**", "**/*.test.ts"]');
  const root = repo({ ".arnes/jardin/console-log.md": weed, "test/a.ts": "console.log(1);\n", "src/b.test.ts": "console.log(1);\n" });
  const w = loadHarness(root).weeds[0]!;
  assert.deepEqual(w.exclude, ["test/**", "**/*.test.ts"]);
  assert.equal(weedApplies(w, "src/api/users.ts"), true);
  assert.equal(weedApplies(w, "test/a.ts"), false);
  assert.equal(weedApplies(w, "src\\b.test.ts"), false);
  assert.deepEqual(scanWeeds(root, [w]).map((x) => x.file), ["src/api/users.ts"]);
});

test("jardín: el escaneo del repo encuentra patrones de varias líneas", () => {
  const weed = ["---", "title: catch vacío", "pattern: 'catch\\s*(\\([^)]*\\))?\\s*\\{\\s*\\}'", "fix: maneja el error", "---", ""].join("\n");
  const root = repo({ ".arnes/jardin/catch.md": weed, "src/c.ts": "try {\n  x();\n} catch (e) {\n}\n" });
  const w = loadHarness(root).weeds.find((x) => x.id === "catch")!;
  assert.deepEqual(scanWeeds(root, [w]).map((x) => [x.file, x.line]), [["src/c.ts", 3]]);
});

test("jardín --desde: solo cuentan las malas hierbas nuevas respecto a la rama base", () => {
  const root = repo();
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: root });
  git("add", "-A");
  git("commit", "-qm", "base");
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const w = loadHarness(root).weeds;
  assert.deepEqual(newWeedHits(root, w, base), [], "lo heredado no cuenta");
  writeFileSync(join(root, "src/api/users.ts"), "export const a = 1;\nconsole.log(a);\nconsole.log('nuevo');\n");
  writeFileSync(join(root, "src/api/nuevo.ts"), "console.log(2);\n");
  assert.deepEqual(newWeedHits(root, w, base).map((x) => [x.file, x.line]), [["src/api/nuevo.ts", 1], ["src/api/users.ts", 3]]);
  assert.throws(() => newWeedHits(root, w, "no-existe"), /rama base/);
});

test("jardín en la interfaz: cuenta por hierba y no lanza nada si está limpio", () => {
  const root = repo();
  sync(root);
  const j = jardin(root);
  assert.deepEqual(j.map((w) => [w.id, w.count, w.hits[0]?.file]), [["console-log", 1, "src/api/users.ts"]]);
  const clean = repo({ "src/api/users.ts": "this.logger.info(1);\n" });
  assert.throws(() => arrancar(clean, "console-log"), /nada que arrancar/);
  assert.throws(() => arrancar(clean, "no-existe"), /no existe/);
});

test("jardín como huerto: el código por zonas y en cuál crece cada mala hierba", () => {
  assert.equal(codeArea("src/ui/index.html"), "src/ui");
  assert.equal(codeArea("docs/x.md"), "docs");
  assert.equal(codeArea("README.md"), "(raíz)");
  const root = repo();
  sync(root);
  const v = jardinView(root);
  assert.equal(v.weeds[0]?.count, 1);
  const api = v.areas.find((a) => a.path === "src/api");
  assert.deepEqual(api?.weeds, { "console-log": 1 });
  assert.ok(v.areas.every((a) => !a.path.startsWith(".")), "sin carpetas ocultas");
});

test("jardín: un YAML mal escrito da un error legible con el archivo", () => {
  const bad = fixture({
    ".arnes/arnes.yaml": "extends: []\n",
    ".arnes/jardin/x.md": '---\ntitle: x\npattern: "console\\.log"\nfix: y\n---\n',
  });
  assert.throws(() => loadHarness(bad), (e: Error) => e instanceof HarnessError && /jardin[\\/]x\.md: YAML inválido/.test(e.message));
});
