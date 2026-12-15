import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addFromSource, parseSource, readSources, updateSources } from "../src/core/sources.ts";
import { parseFrontmatter } from "../src/core/loader.ts";
import { fixture } from "./helpers.ts";

function gitRepo(files: Record<string, string>): string {
  const dir = fixture(files);
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  return dir;
}

test("parseSource entiende owner/repo, ref y URLs de GitHub", () => {
  assert.deepEqual(parseSource("obra/superpowers"), {
    key: "obra/superpowers",
    url: "https://github.com/obra/superpowers.git",
    ref: undefined,
  });
  assert.equal(parseSource("obra/superpowers@v5").ref, "v5");
  assert.equal(parseSource("https://github.com/anthropics/skills/tree/main").key, "anthropics/skills");
  assert.equal(parseSource("https://github.com/anthropics/skills/tree/main").ref, "main");
});

test("add importa skills válidos, conserva licencia y registra el origen", () => {
  const src = gitRepo({
    LICENSE: "MIT License\n\nCopyright (c) autor",
    "skills/bueno/SKILL.md": "---\nname: bueno\ndescription: Hace algo útil\n---\nCuerpo",
    "skills/bueno/scripts/run.sh": "echo hola",
    "skills/malo/SKILL.md": "---\nname: Malo Nombre\ndescription: x\n---\n",
    "tests/fake/SKILL.md": "---\nname: fake\ndescription: no debe importarse\n---\n",
  });
  const layer = fixture({ "arnes.yaml": "" });

  const r = addFromSource(layer, src);
  assert.deepEqual(r.added.map((s) => s.name), ["bueno"]);
  assert.deepEqual(r.added[0]?.scripts, ["scripts/run.sh"]);
  assert.equal(r.skipped[0]?.name, "Malo Nombre");
  assert.equal(r.license, "MIT");
  assert.ok(existsSync(join(layer, "skills/bueno/LICENSE.txt")));

  const rec = Object.values(readSources(layer).sources)[0]!;
  assert.deepEqual(Object.keys(rec.skills), ["bueno"]);
});

test("update respeta ediciones locales salvo --force", () => {
  const src = gitRepo({ "a/SKILL.md": "---\nname: a\ndescription: d\n---\nv1" });
  const layer = fixture({});
  addFromSource(layer, src);

  // Sin cambios locales: actualiza sin quejarse.
  assert.deepEqual(updateSources(layer)[0]?.added.map((s) => s.name), ["a"]);

  appendFileSync(join(layer, "skills/a/SKILL.md"), "\nmío");
  const blocked = updateSources(layer)[0]!;
  assert.equal(blocked.added.length, 0);
  assert.match(blocked.skipped[0]!.reason, /ediciones locales/);
  assert.match(readFileSync(join(layer, "skills/a/SKILL.md"), "utf8"), /mío/);

  updateSources(layer, undefined, true);
  assert.doesNotMatch(readFileSync(join(layer, "skills/a/SKILL.md"), "utf8"), /mío/);
});

test("no pisa un skill propio con el mismo nombre", () => {
  const src = gitRepo({ "x/SKILL.md": "---\nname: x\ndescription: d\n---\nremoto" });
  const layer = fixture({ "skills/x/SKILL.md": "---\nname: x\ndescription: d\n---\npropio" });
  const r = addFromSource(layer, src);
  assert.equal(r.added.length, 0);
  assert.match(r.skipped[0]!.reason, /ya existe/);
});

test("en modo vendor:false las skills importadas van a .gitignore y update las restaura", () => {
  const src = gitRepo({ "a/SKILL.md": "---\nname: a\ndescription: d\n---\nv1" });
  const layer = fixture({ "skills/propio/SKILL.md": "---\nname: propio\ndescription: d\n---\nmío" });
  addFromSource(layer, src, { vendor: false });
  const gi = readFileSync(join(layer, ".gitignore"), "utf8");
  assert.match(gi, /^\/skills\/a\/$/m);
  assert.doesNotMatch(gi, /propio/);

  // Otra máquina: el skill importado no viene en git; update lo trae de vuelta.
  rmSync(join(layer, "skills/a"), { recursive: true });
  assert.deepEqual(updateSources(layer)[0]?.added.map((s) => s.name), ["a"]);
  assert.ok(existsSync(join(layer, "skills/a/SKILL.md")));
});

test("una skill copiada en carpetas de otras IAs se importa una sola vez, la canónica", () => {
  const src = gitRepo({
    ".openclaw/skills/a/SKILL.md": "---\nname: a\ndescription: copia\n---\nopenclaw",
    "skills/a/SKILL.md": "---\nname: a\ndescription: original\n---\ncanónica",
  });
  const layer = fixture({});
  const r = addFromSource(layer, src);
  assert.deepEqual(r.added.map((s) => s.name), ["a"]);
  assert.match(readFileSync(join(layer, "skills/a/SKILL.md"), "utf8"), /canónica/);
});

test("add acepta frontmatter YAML laxo y lo deja válido", () => {
  const src = gitRepo({
    "skills/laxa/SKILL.md": "---\nname: laxa\ndescription: Revisa el diff (base: develop) y opina\n---\nCuerpo",
  });
  const layer = fixture({});
  const r = addFromSource(layer, src);
  assert.deepEqual(r.added.map((s) => s.name), ["laxa"]);
  const text = readFileSync(join(layer, "skills/laxa/SKILL.md"), "utf8");
  assert.equal(parseFrontmatter(text).data.description, "Revisa el diff (base: develop) y opina");
  assert.match(text, /Cuerpo/);
});
