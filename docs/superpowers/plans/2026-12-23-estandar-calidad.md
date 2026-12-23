# Estándar de calidad — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Perfil `calidad` (reglas, skills y malas hierbas) heredado por `jarvis`, y la granja exigiendo lo mismo.

**Architecture:** Contenido en `profiles/calidad/` (perfil empaquetado, se carga desde `bundledProfilesDir()`); `jarvis` lo extiende. Las hierbas ganan `exclude` para evitar falsos positivos. La granja refuerza sus prompts y corre una auditoría de dependencias informativa.

**Tech Stack:** TypeScript/Node 24 (`node --test`), Rust (granja, `cargo test`).

**Spec:** `docs/superpowers/specs/2026-12-23-estandar-calidad-design.md`

## Global Constraints

- Bloque siempre activo (`calidad.md`) ≤ 30 líneas.
- Textos de usuario en español; código en inglés salvo convención del repo; imports con `.ts`; sin `enum`/`namespace`.
- Las hierbas solo bloquean patrones de alta certeza; cada una con tests de "bloquea" y "no bloquea".
- No instalar escáneres; la auditoría solo usa herramientas presentes y nunca bloquea por sí misma.
- Las skills reutilizan las existentes (`diseno-ui`, `web-design-guidelines`, `vercel-react-best-practices`, `vercel-composition-patterns`, `test-driven-development`, `systematic-debugging`, `requesting-code-review`) en vez de duplicarlas.

## Review Focus

- Una línea con `password` sin valor literal (p. ej. `const password = req.body.password`) no debe bloquear.
- `catch { /* motivo */ }` y `catch (e) { log(e) }` no deben bloquear; `catch {}` sí.
- Documentación (`*.md`) y tests (`test/**`, `**/*.test.*`, `**/*_test.*`, `**/tests/**`) quedan fuera de `secreto-en-codigo`, `sql-concatenado` y `eval`.
- `SELECT` en un literal sin concatenación ni interpolación no bloquea.
- Repo sin herramienta de auditoría: la granja no añade paso ni falla.

---

### Task 1: `exclude` en las malas hierbas

**Files:** Modify `src/core/schema.ts` (WeedFrontmatter + `Weed`), `src/core/loader.ts:230`, `src/guardian/runtime.mjs:179` (`weedApplies`), `src/guardian/generate.ts:17`. Test: `test/jardin.test.ts`.

**Interfaces — Produces:** `exclude?: string[]` en `Weed`; `weedApplies(weed, path)` devuelve false si `path` casa con algún glob de `exclude`.

- [ ] Test `"jardín: exclude deja fuera archivos aunque casen los globs"`: hierba con `globs: ["**/*.ts"]`, `exclude: ["test/**"]` → `weedApplies(w, "src/a.ts") === true`, `weedApplies(w, "test/a.ts") === false`; y `scanWeeds` no cuenta `test/a.ts`.
- [ ] Correr: falla. Implementar. Correr `npm run check`: pasa. Commit.

### Task 2: Perfil `calidad` con sus malas hierbas

**Files:** Create `profiles/calidad/arnes.yaml` (`version: 1`), `profiles/calidad/jardin/{secreto-en-codigo,catch-vacio,eval,sql-concatenado,tls-desactivado}.md`; Modify `profiles/jarvis/arnes.yaml` (`extends: [calidad]`); comentar los `catch {}` vacíos de `src/guardian/generate.ts` y `src/ui/index.html`. Test: `test/calidad.test.ts`.

**Interfaces — Consumes:** `exclude` (Task 1), `findWeed(writes, weeds)` de `runtime.mjs`, `loadHarness`.

Valores (regex afinadas por el constructor con estos casos):
- `secreto-en-codigo`: `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`, `gh[pousr]_[A-Za-z0-9]{36}`, `xox[abposr]-[A-Za-z0-9-]{10,}`, `sk-[A-Za-z0-9_-]{32,}`; exclude docs y tests.
- `catch-vacio`: `catch\s*(\([^)]*\))?\s*\{\s*\}` y `except[^:\n]*:\s*pass\b`; globs JS/TS/C#/Java/Kotlin/PHP/Python.
- `eval`: `\beval\s*\(` y `new\s+Function\s*\(`; JS/TS/Python; exclude tests.
- `sql-concatenado`: literal que empieza por `SELECT|INSERT|UPDATE|DELETE` (flag `i`) seguido de `"\s*\+`, o con `${`/`{…}` dentro de `` ` `` / `$"` / `f"`; JS/TS/C#/Java/Python/PHP/Go; exclude tests y docs.
- `tls-desactivado`: `rejectUnauthorized\s*:\s*false`, `verify\s*=\s*False`, `InsecureSkipVerify\s*:\s*true`, `ServerCertificateCustomValidationCallback[^;\n]*=>\s*true`, `danger_accept_invalid_certs\(\s*true`, `NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0`.

- [ ] Test por hierba: lista `block` y lista `allow` (incluye los casos de Review Focus) contra `findWeed`.
- [ ] Test: `loadHarness` de un fixture con `extends: [jarvis]` incluye las 5 hierbas (`from.layer` = `profile:calidad`).
- [ ] Implementar; `npm run check` verde; `npm run arnes -- jardin` sin apariciones nuevas en este repo. Commit.

### Task 3: Reglas y skills del perfil

**Files:** Create `profiles/calidad/rules/calidad.md` (`root: true`, ≤30 líneas, secciones de la spec), `profiles/calidad/skills/buenas-practicas/SKILL.md` + `references/{diseno,front,back,datos,movil-cli-iac}.md`, `profiles/calidad/skills/seguridad/SKILL.md`, `profiles/calidad/skills/proyecto-nuevo/SKILL.md`. Test: `test/calidad.test.ts`.

- [ ] Test: el `AGENTS.md` generado por `sync` de un fixture con `extends: [jarvis]` contiene "## Calidad" y las 3 skills aparecen en `h.skills` con `from.layer` `profile:calidad`; `calidad.md` tiene ≤ 30 líneas.
- [ ] Escribir contenido (detección de tecnología por archivos; remite a las skills existentes listadas en Global Constraints). `npm run check`. Commit.

### Task 4: La granja exige el estándar

**Files:** Modify `granja/src/pipeline.rs` (`implement_prompt`, `review_prompt`, `Kind::Audit`, paso de auditoría tras los checks), `granja/src/config.rs` (`audit: bool` por defecto `true`; `pub fn audit_commands(repo: &Path) -> Vec<String>`).

**Interfaces — Produces:** `audit_commands`: `npm audit --audit-level=high` si hay `package-lock.json`, `pnpm audit` con `pnpm-lock.yaml`, `dotnet list package --vulnerable` con `.sln`/`.csproj` en la raíz, `cargo audit` con `Cargo.toml` si `cargo audit --version` funciona, `pip-audit` con `requirements.txt`/`pyproject.toml` si `pip-audit --version` funciona. `review_prompt(task, diff, audit: Option<&str>)`.

- [ ] Tests Rust: `implement_prompt` contiene "Autorrevisión" y nombra `buenas-practicas` y `seguridad`; `review_prompt` contiene "Diseño", "Seguridad", "Duplicación", "Datos" y, con auditoría, la incluye diciendo que solo cuenta lo que la tarea añadió; `audit_commands` en un temp dir con `package-lock.json` → `["npm audit --audit-level=high"]`, vacío → `[]`.
- [ ] Implementar: la auditoría corre tras los checks verdes, su paso queda en el informe con `ok` = resultado pero **nunca** produce feedback ni corta el ciclo; su salida (cortada a `max_feedback_chars`) va al revisor.
- [ ] `cargo test` en `granja/` verde; `cargo install --path granja --force`. Commit.

### Task 5: Documentación, cerebro y regeneración

**Files:** `README.md`, `docs/CONFIG.md` o `docs/GUARDIAN.md` (sección perfil `calidad`), `.arnes/brain/decisiones/2026-12-23-perfil-calidad.md`, `.arnes/brain/mapa.md` si cambia.

- [ ] `npm run arnes -- sync -q` y `npm run arnes -- sync --global -q`; medir tokens del bloque siempre activo antes/después y anotarlo.
- [ ] `npm run check` + `cargo test` verdes. Commit y push.
- [ ] Revisión de código independiente de toda la rama (skill `requesting-code-review`), corregir lo que encuentre.
