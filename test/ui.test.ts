import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { rememberRepo } from "../src/core/repos.ts";
import { test } from "node:test";
import { granjaArgs, granjaCapture, granjaDefaults, granjaEvidence, granjaReport, saveAnnotated } from "../src/core/granja.ts";
import { identify, lineDiff, overview } from "../src/ui/api.ts";
import { initRepo } from "../src/core/init.ts";
import { httpError, startUi } from "../src/ui/server.ts";
import { fixture } from "./helpers.ts";

function repo(): string {
  const root = fixture({
    ".arnes/arnes.yaml": "version: 1\ntargets: [claude, opencode]\nextends: []\n",
    ".arnes/rules/estilo.md": "---\nroot: true\ndescription: estilo\n---\nResponde corto.\n",
    ".arnes/skills/saludo/SKILL.md": "---\nname: saludo\ndescription: Saluda\n---\nHola.\n",
  });
  execFileSync("git", ["init", "-q"], { cwd: root });
  return root;
}

test("overview resume capas, contenido, pendientes, fidelidad y granja", () => {
  const root = repo();
  const run = { id: "20261215-x", task: "t", branch: "granja/x", approved: true, reason: "", attempts: 2,
    steps: [{ tokens: 100, cost_usd: 0.01 }, { kind: "implement", who: "opencode (deepseek)", tokens: 50, cost_usd: null }] };
  mkdirSync(join(root, ".git/granja/20261215-x"), { recursive: true });
  writeFileSync(join(root, ".git/granja/20261215-x/run.json"), JSON.stringify(run));
  writeFileSync(join(root, ".git/granja/20261215-x/informe.md"), "# informe");

  mkdirSync(join(root, ".git/granja/lotes/1"), { recursive: true });
  writeFileSync(join(root, ".git/granja/lotes/1/tarea-1.txt"), "A");
  writeFileSync(join(root, ".git/granja/lotes/1/resultado-1.json"), JSON.stringify({ id: "x", approved: true, reason: "ok" }));
  writeFileSync(join(root, ".git/granja/lotes/1/tarea-2.txt"), "B");

  const o = overview("repo", root);
  assert.equal(o.moves["revisar>hecha"], "unir", "la página recibe las reglas de arrastre del servidor");
  assert.deepEqual(o.targets, ["claude", "opencode"]);
  assert.ok(o.items.some((i) => i.kind === "skill" && i.id === "saludo" && i.layer === "repo"));
  assert.ok(o.items.some((i) => i.kind === "rule" && i.id === "estilo" && i.tokens > 0));
  assert.ok(o.pending.length > 0 && o.pending.every((p) => p.action !== "unchanged"));
  assert.ok(o.notes.length > 0);
  assert.deepEqual(o.granja.map((r) => [r.id, r.tokens, r.costUsd]), [["20261215-x", 150, 0.01]]);
  assert.equal(o.granja[0]!.who, "opencode (deepseek)", "quién programó sale de la ejecución, no de los roles por defecto");
  assert.deepEqual(o.lotes.map((t) => [t.task, t.approved]), [["A", true], ["B", null]], "B sigue en curso");
  assert.equal(granjaReport(root, "20261215-x"), "# informe");
  assert.equal(granjaReport(root, "../../etc"), undefined, "no sale de la carpeta de informes");
});

function send(url: string, token: string, body: Buffer) {
  return new Promise<{ status: number; body: string }>((ok, fail) => {
    const u = new URL(url);
    const req = request({ host: u.hostname, port: u.port, path: u.pathname, method: "POST", headers: { "x-arnes-token": token } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body: text }));
    });
    req.on("error", fail);
    req.end(body);
  });
}

function call(url: string, opts: { method?: string; token?: string; host?: string } = {}) {
  return new Promise<{ status: number; body: string }>((ok, fail) => {
    const u = new URL(url);
    const headers: Record<string, string> = {};
    if (opts.token) headers["x-arnes-token"] = opts.token;
    if (opts.host) headers.host = opts.host;
    const req = request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method ?? "GET", headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => ok({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", fail);
    req.end();
  });
}

test("el servidor exige token y host propio; sincroniza el repo", async () => {
  const root = repo();
  const ui = await startUi({ repo: root, port: 0 });
  try {
    const page = await call(ui.url);
    assert.equal(page.status, 200);
    assert.ok(page.body.includes(ui.token) && !page.body.includes("__TOKEN__"));
    assert.match(page.body, /<script type="module" src="\/ui\/main\.js">/);
    const mod = await call(`${ui.url}ui/main.js`);
    assert.equal(mod.status, 200);
    assert.match(mod.body, /from "\.\/base\.js"/);
    for (const bad of ["ui/server.ts", "ui/..%2Fserver.ts", "ui/nada.js"]) assert.equal((await call(`${ui.url}${bad}`)).status, 404, bad);

    assert.equal((await call(`${ui.url}api/overview`)).status, 401, "sin token");
    assert.equal((await call(`${ui.url}api/overview`, { token: ui.token, host: "evil.example:80" })).status, 403, "DNS rebinding");

    const o = JSON.parse((await call(`${ui.url}api/overview?scope=repo`, { token: ui.token })).body);
    assert.ok(o.pending.length > 0);

    const r = JSON.parse((await call(`${ui.url}api/sync?scope=repo`, { method: "POST", token: ui.token })).body);
    assert.ok(r.written > 0 && r.skipped.length === 0, JSON.stringify(r));
    assert.ok(existsSync(join(root, "CLAUDE.md")));
    const after = JSON.parse((await call(`${ui.url}api/overview?scope=repo`, { token: ui.token })).body);
    assert.equal(after.pending.length, 0, "queda sincronizado");

    // Edición a mano: aparece como pendiente, se ve el diff y se reemplaza con copia.
    appendFileSync(join(root, "CLAUDE.md"), "\nlínea mía\n");
    const p = JSON.parse((await call(`${ui.url}api/overview?scope=repo`, { token: ui.token })).body).pending;
    assert.deepEqual(p.map((c: { path: string }) => c.path), ["CLAUDE.md"]);
    const d = JSON.parse((await call(`${ui.url}api/diff?scope=repo&path=CLAUDE.md`, { token: ui.token })).body);
    assert.ok(d.lines.some((l: { t: string; s: string }) => l.t === "-" && l.s === "línea mía"), JSON.stringify(d));
    const one = JSON.parse((await call(`${ui.url}api/apply-one?scope=repo&path=CLAUDE.md`, { method: "POST", token: ui.token })).body);
    assert.deepEqual([one.written, one.backups, one.skipped.length], [1, 1, 0]);
    assert.doesNotMatch(readFileSync(join(root, "CLAUDE.md"), "utf8"), /línea mía/);
    assert.ok(readdirSync(join(root, ".arnes/.state/backups")).length === 1);
    const fin = JSON.parse((await call(`${ui.url}api/overview?scope=repo`, { token: ui.token })).body);
    assert.equal(fin.pending.length, 0, "el registro de los demás archivos sigue intacto");
    const bad = await call(`${ui.url}api/granja/run`, { method: "POST", token: ui.token });
    assert.equal(bad.status, 400, "sin tareas no lanza nada");

    // Errores uniformes: lo que el usuario puede corregir es 400 con su motivo; lo desconocido, 404.
    const noDiff = await call(`${ui.url}api/diff?scope=repo&path=nada.md`, { token: ui.token });
    assert.deepEqual([noDiff.status, JSON.parse(noDiff.body).error], [400, "no hay cambios pendientes para nada.md"]);
    const badCol = await call(`${ui.url}api/tablero/move?id=x&to=evil`, { method: "POST", token: ui.token });
    assert.equal(badCol.status, 400);
    assert.match(JSON.parse(badCol.body).error, /columna/);
    assert.equal((await call(`${ui.url}api/no-existe`, { token: ui.token })).status, 404);
    assert.equal((await call(`${ui.url}api/overview`, { method: "DELETE", token: ui.token })).status, 404);
  } finally {
    ui.server.close();
  }
});

test("lineDiff marca añadidos y quitados con contexto", () => {
  const before = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].join("\n");
  const after = before.replace("e", "E");
  const d = lineDiff(before, after);
  assert.deepEqual(d.filter((l) => l.t !== " " && l.t !== "…").map((l) => l.t + l.s), ["-e", "+E"]);
  assert.equal(d[0]?.t, "…", "omite lo que está lejos del cambio");
  assert.deepEqual(lineDiff("x", "x").map((l) => l.t), ["…"]);
});

test("granjaArgs arma `granja paralelo` y rechaza entradas raras", () => {
  assert.deepEqual(granjaArgs("/r", { tareas: ["A", " ", "B & C"], revisa: "claude:haiku", sinQa: true, intentos: 50 }), [
    "-C", "/r", "paralelo", "A", "B & C", "--revisa", "claude:haiku", "--sin-qa", "--intentos", "10",
  ]);
  assert.throws(() => granjaArgs("/r", { tareas: [""] }), /al menos una tarea/);
  assert.throws(() => granjaArgs("/r", { tareas: ["A"], qa: "copilot --borra-todo" }), /rol inválido/);
  assert.deepEqual(granjaArgs("/r", { tareas: ["A"], tickets: ["abc123"] }).slice(-2), ["--ticket", "abc123"]);
  assert.throws(() => granjaArgs("/r", { tareas: ["A"], tickets: ["x --borra"] }), /ticket inválido/);
});

test("la interfaz cambia solo entre repos conocidos", async () => {
  const prev = process.env.ARNES_HOME;
  process.env.ARNES_HOME = fixture({});
  const a = repo();
  const b = repo();
  rememberRepo(b);
  const ui = await startUi({ repo: a, port: 0 });
  try {
    const sc = JSON.parse((await call(`${ui.url}api/scopes`, { token: ui.token })).body);
    assert.deepEqual(sc.repos, [resolve(a), resolve(b)]);
    const no = await call(`${ui.url}api/repo?path=${encodeURIComponent(fixture({}))}`, { method: "POST", token: ui.token });
    assert.equal(no.status, 403, "ruta arbitraria rechazada");
    const ok = await call(`${ui.url}api/repo?path=${encodeURIComponent(b)}`, { method: "POST", token: ui.token });
    assert.equal(ok.status, 200);
    const o = JSON.parse((await call(`${ui.url}api/overview?scope=repo`, { token: ui.token })).body);
    assert.equal(resolve(o.root), resolve(b));
  } finally {
    ui.server.close();
    if (prev === undefined) delete process.env.ARNES_HOME;
    else process.env.ARNES_HOME = prev;
  }
});

test("elegir carpeta: reconoce el proyecto o lo prepara; /api/init solo tras elegir", async () => {
  const root = repo();
  assert.deepEqual(identify(join(root, ".arnes")), { repo: root }, "desde una subcarpeta encuentra la raíz");
  const plain = fixture({ "src/a.ts": "x" });
  execFileSync("git", ["init", "-q"], { cwd: plain });
  mkdirSync(join(plain, "src", "deep"), { recursive: true });
  assert.deepEqual(identify(join(plain, "src", "deep")), { needsInit: resolve(plain) }, "propone la raíz git");
  initRepo(plain, []);
  assert.ok(existsSync(join(plain, ".arnes", "arnes.yaml")) && existsSync(join(plain, ".arnes", "brain")));
  assert.throws(() => initRepo(plain, []), /ya existe/);

  const ui = await startUi({ port: 0 });
  try {
    assert.equal((await call(`${ui.url}api/init`, { method: "POST", token: ui.token })).status, 400, "sin carpeta elegida no prepara nada");
  } finally {
    ui.server.close();
  }
});

test("roles por defecto de la granja: global y el repo encima", () => {
  const prev = process.env.ARNES_HOME;
  process.env.ARNES_HOME = fixture({ "granja.toml": '[roles.implement]\nagent = "claude"\n[roles.qa]\nagent = "copilot"\n' });
  try {
    const root = fixture({ ".arnes/granja.toml": '[roles.qa]\nagent = "cursor"\n' });
    assert.deepEqual(granjaDefaults(root), { implementa: "claude", qa: "cursor" });
    assert.deepEqual(granjaDefaults(fixture({})), { implementa: "claude", qa: "copilot" });
  } finally {
    if (prev === undefined) delete process.env.ARNES_HOME;
    else process.env.ARNES_HOME = prev;
  }
});

test("httpError: los fallos internos no muestran rutas ni detalles", () => {
  const sys = Object.assign(new Error("ENOENT: no such file, open 'C:\\secreto\\x.json'"), { code: "ENOENT" });
  const out = httpError(sys);
  assert.equal(out.status, 500);
  assert.doesNotMatch(out.error, /secreto|ENOENT/);
  assert.deepEqual(httpError(new Error("escriba qué quiere hacer")), { status: 400, error: "escriba qué quiere hacer" });
});

test("tarjeta por partes: informe, evidencia del flujo y capturas, sin salir de la carpeta", async () => {
  const root = repo();
  const run = join(root, ".git/granja/20261223-f");
  mkdirSync(join(run, "capturas"), { recursive: true });
  writeFileSync(join(run, "informe.md"), "# informe");
  writeFileSync(join(run, "run.json"), JSON.stringify({ steps: [{ attempt: 1, kind: "implement", who: "claude", ok: true, seconds: 30, tokens: 900, detail: "largo", log: "x" }] }));
  writeFileSync(join(run, "1-flujo.json"), JSON.stringify({ url: "http://localhost:3000", pasos: [
    { nota: "abrir", hacer: "ir", ok: true, captura: "capturas/1-1.png" },
    { nota: "guardar", hacer: "clic", ok: false, error: "no hay botón" },
  ] }));
  writeFileSync(join(run, "2-flujo.json"), "{roto");
  writeFileSync(join(run, "capturas/1-1.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeFileSync(join(root, ".git/granja/informe.md"), "fuera");

  const ev = granjaEvidence(root, "20261223-f");
  assert.deepEqual(ev.map((e) => [e.attempt, e.pasos.map((p) => [p.ok, p.captura])]), [[1, [[true, "1-1.png"], [false, undefined]]]], "el intento roto se salta");
  assert.equal(granjaCapture(root, "20261223-f", "1-1.png")?.length, 4);
  for (const [id, name] of [["20261223-f", "../informe.md"], ["20261223-f", "x.png"], ["..", "1-1.png"]]) assert.equal(granjaCapture(root, id!, name!), undefined, `${id} ${name}`);
  assert.equal(granjaReport(root, ".."), undefined, "`..` no es una ejecución");
  assert.deepEqual(granjaEvidence(root, ".."), []);

  const ui = await startUi({ repo: root, port: 0 });
  try {
    const get = (path: string) => call(`${ui.url}api/granja/${path}`, { token: ui.token });
    assert.deepEqual(JSON.parse((await get("20261223-f")).body), {
      markdown: "# informe",
      steps: [{ attempt: 1, kind: "implement", who: "claude", ok: true, seconds: 30, tokens: 900 }],
    }, "regresión: el informe llega como { markdown }; los pasos sin detalle ni log");
    assert.equal(JSON.parse((await get("20261223-f/flujo")).body)[0].pasos[1].error, "no hay botón");
    const png = await get("20261223-f/capturas/1-1.png");
    assert.equal(png.status, 200);
    assert.match(png.body, /PNG/);
    for (const bad of ["20261223-f/capturas/..%2Finforme.md", "20261223-f/capturas/2-1.png", "..%2F..%2Fx", "20261223-f/otra"]) assert.equal((await get(bad)).status, 404, bad);

    // La captura con las marcas del usuario se guarda aparte; la original no se toca.
    const marked = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const up = await send(`${ui.url}api/granja/20261223-f/capturas/1-1.png`, ui.token, marked);
    assert.equal(up.status, 200, up.body);
    assert.deepEqual(readFileSync(join(run, "capturas/1-1.anotada.png")), marked);
    assert.equal(readFileSync(join(run, "capturas/1-1.png")).length, 4, "la original sigue igual");
    assert.equal((await get("20261223-f/capturas/1-1.anotada.png")).status, 200);
    assert.equal((await send(`${ui.url}api/granja/20261223-f/capturas/1-1.png`, ui.token, Buffer.from("no soy png"))).status, 400);
    assert.equal((await send(`${ui.url}api/granja/20261223-f/capturas/9-9.png`, ui.token, marked)).status, 400, "solo capturas que existen");
    assert.equal((await send(`${ui.url}api/granja/20261223-f/flujo`, ui.token, marked)).status, 404);
    assert.throws(() => saveAnnotated(root, "..", "1-1.png", marked), /no existe/);
  } finally {
    ui.server.close();
  }
});
