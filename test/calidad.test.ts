import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { build } from "../src/core/engine.ts";
import { loadHarness } from "../src/core/loader.ts";
// @ts-ignore: runtime en JS puro (se incrusta en los scripts generados)
import { findWeed } from "../src/guardian/runtime.mjs";
import { fixture } from "./helpers.ts";

const h = loadHarness(fixture({ ".arnes/arnes.yaml": "extends: [jarvis]\n" }));
const weed = (id: string) => {
  const w = h.weeds.find((x) => x.id === id);
  assert.ok(w, `falta la mala hierba ${id}`);
  return w;
};
const hits = (id: string, path: string, text: string) => findWeed([{ path, text }], [weed(id)]) !== null;

/** Cada caso: [ruta, texto]. */
type Case = [string, string];
const CASES: Record<string, { block: Case[]; allow: Case[] }> = {
  "secreto-en-codigo": {
    block: [
      ["src/aws.ts", 'const key = "AKIAABCDEFGHIJKLMNOP";'],
      ["config/id_rsa", "-----BEGIN RSA PRIVATE KEY-----"],
      ["src/gh.py", 'TOKEN = "ghp_' + "a".repeat(36) + '"'],
      ["src/ai.cs", 'var k = "sk-' + "b".repeat(40) + '";'],
      ["src/pay.ts", 'const k = "sk_live_' + "c".repeat(24) + '";'],
      ["src/gh.ts", 'const t = "github_pat_' + "d".repeat(82) + '";'],
    ],
    allow: [
      ["src/login.ts", "const password = req.body.password;"],
      ["src/env.ts", "const key = process.env.OPENAI_API_KEY;"],
      ["docs/seguridad.md", 'ejemplo: "AKIAABCDEFGHIJKLMNOP"'],
      ["test/aws.test.ts", 'const key = "AKIAABCDEFGHIJKLMNOP";'],
      ["src/Api.Tests/KeyTests.cs", 'var k = "AKIAABCDEFGHIJKLMNOP";'],
      ["src/css.ts", 'const cls = "task-list-item";'],
      [".env", "OPENAI_API_KEY=sk-" + "e".repeat(40)],
    ],
  },
  "catch-vacio": {
    block: [
      ["src/a.ts", "try { x(); } catch {}"],
      ["src/a.ts", "try { x(); } catch (e) {\n}"],
      ["src/A.cs", "try { X(); } catch (Exception) { }"],
      ["src/a.py", "try:\n    x()\nexcept ValueError:\n    pass\n"],
    ],
    allow: [
      ["src/a.ts", "try { x(); } catch { /* best-effort: el caché es opcional */ }"],
      ["src/a.ts", "try { x(); } catch (e) { log(e); }"],
      ["src/a.ts", "p.catch(() => {});"],
      ["src/a.py", "try:\n    x()\nexcept ValueError:\n    pass  # opcional: sin caché seguimos\n"],
      ["docs/a.md", "catch {}"],
    ],
  },
  eval: {
    block: [
      ["src/a.js", "const r = eval(code);"],
      ["src/a.ts", "const f = new Function('a', body);"],
      ["src/a.py", "result = eval(expr)"],
    ],
    allow: [
      ["src/a.ts", "const r = evaluate(code);"],
      ["src/a.ts", "model.eval();"],
      ["test/a.test.ts", "eval('1')"],
      ["src/a.rs", "eval(x)"],
    ],
  },
  "sql-concatenado": {
    block: [
      ["src/repo.ts", 'db.query("SELECT * FROM users WHERE id = " + id);'],
      ["src/repo.ts", "db.query(`SELECT * FROM users WHERE id = ${id}`);"],
      ["src/Repo.cs", 'cmd.CommandText = $"DELETE FROM Users WHERE Id = {id}";'],
      ["src/repo.py", 'cur.execute(f"UPDATE users SET name = {name}")'],
      ["src/Repo.java", 'stmt.execute("INSERT INTO t VALUES (" + v + ")");'],
      ["src/repo.ts", "db.query(\"SELECT * FROM users WHERE name = '\" + name + \"'\");"],
      ["src/Repo.cs", 'ctx.Users.FromSqlRaw($"SELECT * FROM Users WHERE Id = {id}");'],
      ["src/Repo.cs", 'cmd.CommandText = "UPDATE dbo.Users SET Name = \'" + name + "\'";'],
      ["src/repo.py", 'cur.execute("SELECT * FROM t WHERE a = %s" % a)'],
      ["src/repo.py", 'cur.execute("SELECT * FROM t WHERE a = {}".format(a))'],
      ["src/repo.py", 'cur.execute(f"""SELECT * FROM t WHERE a = {a}""")'],
      ["src/repo.php", '$q = "SELECT * FROM t WHERE id = " . $id;'],
      ["src/repo.go", 'q := fmt.Sprintf("SELECT * FROM t WHERE id = %d", id)'],
    ],
    allow: [
      ["src/repo.ts", 'db.query("SELECT * FROM users WHERE id = $1", [id]);'],
      ["src/repo.ts", "await sql`SELECT * FROM users WHERE id = ${id}`;"],
      ["src/repo.ts", "await db.sql`SELECT * FROM users WHERE id = ${id}`;"],
      ["src/Repo.java", 'String q = "SELECT id FROM users " +\n    "WHERE id = ?";'],
      ["src/repo.py", 'cur.execute("SELECT * FROM t WHERE a = %s", (a,))'],
      ["src/Repo.cs", 'ctx.Users.FromSqlInterpolated($"SELECT * FROM Users WHERE Id = {id}");'],
      ["src/Repo.cs", 'await ctx.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM Users WHERE Id = {id}");'],
      ["src/ui.ts", 'label = "Select an option: " + name;'],
      ["src/ui.ts", "msg = `Select the file from ${dir}`;"],
      ["test/repo.test.ts", 'db.query("SELECT * FROM users WHERE id = " + id);'],
    ],
  },
  "tls-desactivado": {
    block: [
      ["src/a.ts", "new https.Agent({ rejectUnauthorized: false })"],
      ["src/a.py", "requests.get(url, verify=False)"],
      ["src/a.go", "&tls.Config{InsecureSkipVerify: true}"],
      ["src/A.cs", "handler.ServerCertificateCustomValidationCallback = (a, b, c, d) => true;"],
      ["src/a.rs", ".danger_accept_invalid_certs(true)"],
      ["src/A.cs", "handler.ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator;"],
      ["src/a.py", "ctx.verify_mode = ssl.CERT_NONE"],
      [".github/workflows/ci.yml", "NODE_TLS_REJECT_UNAUTHORIZED=0"],
    ],
    allow: [
      ["src/a.ts", "new https.Agent({ rejectUnauthorized: true })"],
      ["src/a.py", "requests.get(url, verify=ca_bundle)"],
      ["test/tls.test.ts", "new https.Agent({ rejectUnauthorized: false })"],
    ],
  },
};

for (const [id, { block, allow }] of Object.entries(CASES)) {
  test(`calidad: ${id} bloquea lo que debe`, () => {
    for (const [path, text] of block) assert.equal(hits(id, path, text), true, `debía bloquear ${path}: ${text}`);
  });
  test(`calidad: ${id} no da falsas alarmas`, () => {
    for (const [path, text] of allow) assert.equal(hits(id, path, text), false, `no debía bloquear ${path}: ${text}`);
  });
}

test("calidad: jarvis hereda el perfil calidad con sus malas hierbas", () => {
  assert.ok(h.layers.includes("profile:calidad"), h.layers.join(", "));
  assert.ok(h.layers.indexOf("profile:calidad") < h.layers.indexOf("profile:jarvis"));
  for (const id of Object.keys(CASES)) assert.equal(weed(id).from.layer, "profile:calidad");
});

test("calidad: reglas siempre activas cortas y skills a demanda, en el AGENTS.md generado", () => {
  const rule = h.rules.find((r) => r.id === "calidad");
  assert.ok(rule && rule.root, "la regla calidad debe estar siempre activa");
  assert.equal(rule.from.layer, "profile:calidad");
  const lines = readFileSync(rule.from.file, "utf8").split(/\r?\n/).filter((l) => l.trim()).length;
  assert.ok(lines <= 30, `calidad.md tiene ${lines} líneas (máx. 30)`);
  for (const id of ["buenas-practicas", "seguridad", "proyecto-nuevo"]) {
    assert.equal(h.skills.find((x) => x.id === id)?.from.layer, "profile:calidad", `falta la skill ${id}`);
  }
  const root = fixture({ ".arnes/arnes.yaml": "targets: [codex]\nextends: [jarvis]\n" });
  const agents = build(root).files.find((f) => f.path === "AGENTS.md");
  assert.match(String(agents?.content), /## Calidad \(cualquier lenguaje\)/);
  assert.match(String(agents?.content), /sql-concatenado|SQL armado pegando texto/);
});

test("calidad: con rutas absolutas, exclude mira la ruta dentro del repo", () => {
  const cwd = "C:/Users/x/test/miapp";
  const catchEmpty = [weed("catch-vacio")];
  assert.ok(findWeed([{ path: "C:\\Users\\x\\test\\miapp\\src\\a.ts", text: "try { x(); } catch {}" }], catchEmpty, { cwd }));
  assert.equal(findWeed([{ path: `${cwd}/test/a.test.ts`, text: "try { x(); } catch {}" }], catchEmpty, { cwd }), null);
  assert.ok(findWeed([{ path: "D:/repos/LoadTests/src/a.ts", text: "catch {}" }], catchEmpty, { cwd: "D:/repos/LoadTests" }));
});

test("calidad: solo bloquea lo nuevo, no lo que el archivo ya tenía", () => {
  const legacy = "try { a(); } catch {}\n";
  const prior = () => legacy;
  const w = [weed("catch-vacio")];
  assert.equal(findWeed([{ path: "src/a.ts", text: legacy + "const b = 1;\n" }], w, { prior }), null);
  assert.ok(findWeed([{ path: "src/a.ts", text: legacy + "try { b(); } catch (e) {}\n" }], w, { prior }));
  assert.ok(findWeed([{ path: "src/a.ts", text: legacy }], w, { prior: () => "" }));
});
