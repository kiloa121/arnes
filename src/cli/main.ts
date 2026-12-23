#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ADAPTERS } from "../adapters/index.ts";
import { build, sync } from "../core/engine.ts";
import { buildGlobal, globalHealth, globalRoot, loadGlobalHarness, removeGlobal, syncGlobal, type GlobalHealth } from "../core/global.ts";
import { applyImports, discoverImports, selectImports, type ImportCandidate } from "../core/importer.ts";
import {
  arnesHome,
  bundledProfilesDir,
  findProfile,
  findRepoRoot,
  HARNESS_DIR,
  HarnessError,
  listProfiles,
  loadHarness,
  profilesDir,
} from "../core/loader.ts";
import { lintBrain } from "../core/brain.ts";
import { BUILTIN_RULES } from "../guardian/rules.ts";
// @ts-ignore: runtime en JS puro (se incrusta en los scripts generados)
import { findViolation } from "../guardian/runtime.mjs";
import { TARGET_IDS, type TargetId } from "../core/schema.ts";
import type { FidelityNote } from "../core/types.ts";
import type { PlannedChange } from "../core/writer.ts";
import { budgetWarnings } from "../core/budget.ts";
import { addFromSource, listSource, readSources, updateSources, type AddResult } from "../core/sources.ts";
import { rememberRepo } from "../core/repos.ts";
import { initRepo } from "../core/init.ts";
import { newWeedHits, scanWeeds, weedTask } from "../core/jardin.ts";
import { granjaBin } from "../core/granja.ts";
import { startUi } from "../ui/server.ts";

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), "../../templates");

const HELP = `arnes — una sola fuente de configuración para todos tus agentes de IA

Uso: arnes <comando> [opciones]

Comandos:
  init [--profile <p>] [--no-base]  Crea .arnes/ (hereda el perfil "base" si existe)
  sync [--dry-run] [--force]    Genera la config nativa de cada agente
  status [--exit-code]          Muestra qué cambiaría y si hay ediciones manuales
  report                        Matriz de fidelidad: qué se tradujo completo, con pérdida u omitido
  doctor                        Revisa agentes instalados, validez y presupuesto de contexto
  profile list | new <p> [--local]  Perfiles (en el repo de arnes, o solo esta máquina)

Global (tu config en cualquier carpeta: ~/.claude, ~/.codex, ~/.config/opencode…):
  global init [--profile <p>]   Crea ~/.arnes/arnes.yaml (hereda "base", agentes instalados)
  sync --global [--dry-run]     Compila ~/.arnes a la config de usuario de cada IA
  status --global | report --global
  global status [--exit-code]   ¿Está al día? (sync pendiente, cambios sin subir, remoto adelantado)
  global remove [--dry-run]     Quita lo que escribió arnes (tu config se queda)

Cerebro (memoria del proyecto en .arnes/brain/):
  brain init | status | lint    Crear, ver o revisar el cerebro
  brain promote <lección>       Mover una lección a tu perfil (sirve en todos los proyectos)

Guardián (bloquea operaciones destructivas en todas las IAs):
  guard test "<comando>"        Probar si un comando se bloquearía

Importar lo que ya tienes en tus IAs (skills, agentes, comandos, reglas):
  import [--global] [--dry-run]  Del repo a .arnes/, o con --global de ~/.claude, ~/.cursor… a ~/.arnes
         [--from claude,cursor] [--only a,b] [--skip a,b] [--rules] [--force] [--profile <p>]

Skills desde GitHub (o cualquier repo git):
  add <owner/repo[@ref]|url> [--skill a,b] [--profile <p>|--global] [--list] [--force]
                                Importa skills al .arnes del repo o a un perfil
  update [owner/repo] [--profile <p>|--global]
                                Actualiza lo importado (respeta ediciones locales)
  sources [--profile <p>]       Lista los orígenes importados

Jardín (malas prácticas prohibidas, en .arnes/jardin/):
  jardin [--exit-code] [--desde <rama>] [-v]  Busca las malas hierbas (sin IA); --desde: solo las nuevas, falla si hay
  jardin arrancar <id>          La granja las corrige todas en una rama aislada

Interfaz gráfica:
  ui [--port <n>] [--no-open]   Panel en el navegador (repo actual y global); Ctrl+C para cerrar

Opciones comunes:
  -t, --target <id>   Limitar a uno o varios agentes (${TARGET_IDS.join(", ")})
  -C, --cwd <ruta>    Ejecutar como si estuvieras en <ruta>
`;

const c = {
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
};

const ACTION_LABEL: Record<PlannedChange["action"], string> = {
  create: c.green("+ crear     "),
  update: c.green("~ actualizar"),
  unchanged: c.dim("= igual     "),
  unmerge: c.yellow("- quitar    "),
  adopt: c.dim("= adoptar   "),
  drift: c.yellow("! editado   "),
  conflict: c.red("! ajeno     "),
  delete: c.yellow("- borrar    "),
  orphan: c.yellow("? huérfano  "),
};

function printChanges(changes: PlannedChange[], verbose = false, prefix = ""): void {
  for (const ch of changes) {
    if (!verbose && (ch.action === "unchanged" || ch.action === "adopt")) continue;
    const shared = ch.mode === "merge" ? " (fusión)" : ch.mode === "block" ? " (bloque)" : "";
    const why = ch.reason ? ` — ${ch.reason}` : "";
    console.log(`  ${ACTION_LABEL[ch.action]} ${prefix}${ch.path}${c.dim(shared + why)}`);
  }
  const blocked = changes.filter((x) => x.action === "drift" || x.action === "conflict");
  if (blocked.length) {
    console.log(
      c.yellow(
        `\n  ${blocked.length} archivo(s) con cambios que no son del arnés. ` +
          `Pasa el cambio a .arnes/ o usa --force (se guarda copia en .arnes/.state/backups).`,
      ),
    );
  }
}

function summarizeNotes(notes: FidelityNote[]): void {
  const lossy = notes.filter((n) => n.fidelity !== "full");
  if (!lossy.length) return;
  console.log(c.dim(`\n  ${lossy.length} traducción(es) con pérdida u omitidas — ver \`arnes report\``));
}

function requireRoot(cwd: string): string {
  const root = findRepoRoot(cwd);
  if (!root) throw new HarnessError(`no hay ${HARNESS_DIR}/ aquí ni en carpetas superiores. Ejecuta \`arnes init\`.`);
  return root;
}

function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      target: { type: "string", short: "t", multiple: true },
      cwd: { type: "string", short: "C" },
      "dry-run": { type: "boolean" },
      force: { type: "boolean" },
      "exit-code": { type: "boolean" },
      desde: { type: "string" },
      profile: { type: "string", multiple: true },
      skill: { type: "string", multiple: true },
      list: { type: "boolean" },
      base: { type: "boolean", default: true },
      local: { type: "boolean" },
      verbose: { type: "boolean", short: "v" },
      quiet: { type: "boolean", short: "q" },
      global: { type: "boolean", short: "g" },
      from: { type: "string", multiple: true },
      only: { type: "string", multiple: true },
      skip: { type: "string", multiple: true },
      rules: { type: "boolean" },
      port: { type: "string" },
      open: { type: "boolean", default: true },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, ...rest] = positionals;
  const cwd = resolve(values.cwd ?? process.cwd());
  const only = (values.target ?? []).flatMap((t) => t.split(",")) as TargetId[];
  for (const t of only) {
    if (!TARGET_IDS.includes(t)) throw new HarnessError(`agente desconocido: ${t}`);
  }

  if (!cmd || values.help) {
    console.log(HELP);
    return 0;
  }

  switch (cmd) {
    case "init": {
      // Por defecto se hereda el perfil `base` si existe (--no-base para evitarlo).
      const profiles = initRepo(cwd, values.profile?.length ? values.profile : values.base ? undefined : []);
      for (const p of profiles) {
        if (!findProfile(p)) console.log(c.yellow(`! el perfil "${p}" no existe todavía (arnes profile new ${p})`));
      }
      if (profiles.length) console.log(c.dim(`  hereda: ${profiles.join(", ")}`));
      console.log(`${c.green("✓")} creado ${HARNESS_DIR}/ — edita ${HARNESS_DIR}/arnes.yaml y ejecuta \`arnes sync\``);
      return 0;
    }

    case "sync": {
      const g = values.global;
      const out = g
        ? syncGlobal({ dryRun: values["dry-run"], force: values.force, only })
        : sync(requireRoot(cwd), { dryRun: values["dry-run"], force: values.force, only });
      if (!g && !values["dry-run"]) rememberRepo(out.harness.root); // para cambiar de repo en `arnes ui`
      if (values.quiet) return out.result?.skipped.some((s) => s.action !== "orphan") ? 1 : 0;
      console.log(c.bold(g ? "arnes sync --global" : "arnes sync") + c.dim(` · capas: ${out.harness.layers.join(" → ")}`));
      printChanges(out.changes, values.verbose, g ? "~/" : "");
      if (out.result) {
        console.log(
          `\n${c.green("✓")} ${out.result.written.length} escrito(s), ${out.result.deleted.length} borrado(s), ` +
            `${out.result.skipped.length} omitido(s)`,
        );
      } else {
        console.log(c.dim("\n(simulación: no se escribió nada)"));
      }
      summarizeNotes(out.notes);
      return out.result?.skipped.some((s) => s.action !== "orphan") ? 1 : 0;
    }

    case "brain": {
      const [sub = "status", arg] = rest;
      const root = requireRoot(cwd);
      const brainDir = join(root, HARNESS_DIR, "brain");
      if (sub === "init") {
        if (existsSync(brainDir)) throw new HarnessError(`${brainDir} ya existe`);
        cpSync(join(TEMPLATES, "brain"), brainDir, { recursive: true });
        console.log(`${c.green("✓")} cerebro creado en ${HARNESS_DIR}/brain/ — ejecuta \`arnes sync\``);
        return 0;
      }
      const h = loadHarness(root);
      const b = h.brain;
      if (sub === "status") {
        if (!b.present) console.log(c.yellow(`Este repo no tiene cerebro. Créalo con \`arnes brain init\`.`));
        const repo = b.notes.filter((n) => n.layer === "repo");
        const count = (k: string) => repo.filter((n) => n.kind === k).length;
        console.log(c.bold("Cerebro del proyecto") + c.dim(b.enabled ? "" : " (desactivado en arnes.yaml)"));
        console.log(`  mapa         ${b.map ? `${b.map.split("\n").length} líneas` : c.dim("vacío")}`);
        console.log(`  decisiones   ${count("decision")}`);
        console.log(`  lecciones    ${count("leccion")}`);
        console.log(`  dudas (qa)   ${b.qaCount}`);
        console.log(`  tareas       ${b.tasks.filter((t) => t.status !== "done").length} abiertas / ${b.tasks.length}`);
        const global = b.notes.filter((n) => n.layer !== "repo");
        console.log(`  globales     ${global.length} lección(es) de perfiles`);
        return 0;
      }
      if (sub === "lint") {
        const issues = lintBrain(root, b);
        if (!issues.length) console.log(`${c.green("✓")} cerebro en orden`);
        for (const i of issues) console.log(`  ${i.level === "error" ? c.red("✗") : c.yellow("!")} ${i.where}: ${i.message}`);
        return issues.length && values["exit-code"] ? 2 : 0;
      }
      if (sub === "promote") {
        if (!arg) throw new HarnessError("uso: arnes brain promote <lección> [--profile base]");
        const profile = values.profile?.[0] ?? "base";
        const src = join(brainDir, "lecciones", `${arg}.md`);
        if (!existsSync(src)) throw new HarnessError(`no existe ${src}`);
        const destDir = join(findProfile(profile) ?? join(bundledProfilesDir(), profile), "brain", "lecciones");
        mkdirSync(destDir, { recursive: true });
        const text = readFileSync(src, "utf8").replace(/^scope:\s*global\s*\n/m, "");
        writeFileSync(join(destDir, `${arg}.md`), text);
        rmSync(src);
        console.log(`${c.green("✓")} lección movida al perfil ${profile}: ${join(destDir, `${arg}.md`)}`);
        return 0;
      }
      throw new HarnessError("uso: arnes brain init | status | lint | promote <lección>");
    }

    case "guard": {
      const [sub, ...cmdParts] = rest;
      if (sub !== "test" || !cmdParts.length) {
        throw new HarnessError('uso: arnes guard test "<comando o consulta>"   (prueba si el guardián lo bloquearía)');
      }
      const root = findRepoRoot(cwd);
      const g = root ? loadHarness(root).guardian : { enabled: true, rules: BUILTIN_RULES, allow: [] as string[] };
      const hit = findViolation([cmdParts.join(" ")], g.rules, g.allow);
      if (!g.enabled) console.log(c.yellow("(el guardián está desactivado en este repo)"));
      if (hit) {
        console.log(`${c.red("✗ BLOQUEADO")} ${c.dim(`[${hit.rule.id}]`)} ${hit.rule.reason}`);
        return 2;
      }
      console.log(`${c.green("✓ permitido")}`);
      return 0;
    }

    case "status": {
      const out = values.global ? syncGlobal({ dryRun: true, only }) : sync(requireRoot(cwd), { dryRun: true, only });
      const pending = out.changes.filter((x) => x.action !== "unchanged");
      if (!pending.length) {
        console.log(`${c.green("✓")} todo sincronizado (${out.files.length} archivos)`);
        return 0;
      }
      printChanges(pending, true, values.global ? "~/" : "");
      return values["exit-code"] ? 2 : 0;
    }

    case "report": {
      const out = values.global ? buildGlobal(only) : build(requireRoot(cwd), only);
      const byTarget = new Map<string, FidelityNote[]>();
      for (const n of out.notes) byTarget.set(n.target, [...(byTarget.get(n.target) ?? []), n]);
      const icon = { full: c.green("✓"), lossy: c.yellow("◐"), skipped: c.red("✗") };
      for (const [t, notes] of byTarget) {
        console.log(c.bold(`\n${ADAPTERS[t as TargetId].name}`));
        for (const n of notes) {
          if (n.fidelity === "full" && !values.verbose) continue;
          console.log(`  ${icon[n.fidelity]} ${n.feature}/${n.item}${n.reason ? c.dim(" — " + n.reason) : ""}`);
        }
        const full = notes.filter((n) => n.fidelity === "full").length;
        console.log(c.dim(`  ${full}/${notes.length} completos`));
      }
      return 0;
    }

    case "global": {
      const [sub] = rest;
      const home = arnesHome();
      const cfg = join(home, "arnes.yaml");
      if (sub === "init") {
        if (existsSync(cfg)) throw new HarnessError(`${cfg} ya existe`);
        const installed = Object.values(ADAPTERS)
          .filter((a) => a.binaries.some((b) => which(b)))
          .map((a) => a.id);
        const targets = only.length ? only : installed.length ? installed : ["claude"];
        const profiles = values.profile?.length ? values.profile : values.base && findProfile("base") ? ["base"] : [];
        mkdirSync(home, { recursive: true });
        writeFileSync(
          cfg,
          [
            "# Configuración GLOBAL de arnes: vale para tus IAs en cualquier carpeta.",
            "# Se compila con `arnes sync --global` a ~/.claude, ~/.codex, ~/.config/opencode…",
            "# En los repos con .arnes/ propio, lo del repo se suma encima.",
            "# Puedes añadir rules/, skills/, agents/ y commands/ junto a este archivo.",
            "version: 1",
            `targets: [${targets.join(", ")}]`,
            `extends: [${profiles.join(", ")}]`,
            "",
          ].join("\n"),
        );
        console.log(`${c.green("✓")} creado ${cfg}`);
        console.log(c.dim(`  agentes: ${targets.join(", ")} · hereda: ${profiles.join(", ") || "(nada)"}`));
        console.log(c.dim("  Revisa con `arnes sync --global --dry-run` y aplica con `arnes sync --global`."));
        return 0;
      }
      if (sub === "remove") {
        const out = removeGlobal({ dryRun: values["dry-run"] });
        if (!out.changes.length) {
          console.log(c.dim("nada que quitar"));
          return 0;
        }
        printChanges(out.changes, true, "~/");
        if (out.result) console.log(`\n${c.green("✓")} ${out.result.written.length} limpiado(s), ${out.result.deleted.length} borrado(s)`);
        else console.log(c.dim("\n(simulación: no se escribió nada)"));
        return 0;
      }
      if (!sub || sub === "status") {
        console.log(`config global: ${existsSync(cfg) ? cfg : c.dim("(no existe: arnes global init)")}`);
        console.log(c.dim(`escribe en: ${globalRoot()}`));
        if (!existsSync(cfg)) return 0;
        const stale = printGlobalHealth(globalHealth({ fetch: true }));
        return stale && values["exit-code"] ? 2 : 0;
      }
      throw new HarnessError(`subcomando desconocido: global ${sub}`);
    }

    case "jardin": {
      const [sub = "revisar", id] = rest;
      const root = requireRoot(cwd);
      const h = loadHarness(root);
      if (!h.weeds.length) {
        console.log(c.dim(`Sin malas hierbas definidas. Créalas en ${HARNESS_DIR}/jardin/<id>.md (ver docs/JARDIN.md).`));
        return 0;
      }
      // --desde <rama> (o GRANJA_BASE, que pone la granja): solo lo nuevo respecto a esa base, y falla si hay algo.
      const desde = values.desde ?? process.env.GRANJA_BASE;
      if (sub === "revisar" && desde) {
        const nuevas = newWeedHits(root, h.weeds, desde);
        for (const x of nuevas) console.log(`${c.yellow("✗")} ${c.bold(x.weed)} ${x.file}:${x.line}  ${c.dim(x.text)}`);
        console.log(nuevas.length ? c.yellow(`\n${nuevas.length} mala(s) hierba(s) nueva(s) respecto a ${desde}.`) : `${c.green("✓")} sin malas hierbas nuevas respecto a ${desde}`);
        return nuevas.length ? 2 : 0;
      }
      const hits = scanWeeds(root, h.weeds);
      if (sub === "revisar") {
        for (const w of h.weeds) {
          const mine = hits.filter((x) => x.weed === w.id);
          console.log(`${mine.length ? c.yellow("✗") : c.green("✓")} ${c.bold(w.id)} ${c.dim(`— ${w.title}`)}  ${mine.length ? `${mine.length} sitio(s)` : c.dim("limpio")}`);
          for (const x of mine.slice(0, values.verbose ? Infinity : 10)) console.log(c.dim(`    ${x.file}:${x.line}  ${x.text}`));
          if (mine.length > 10 && !values.verbose) console.log(c.dim(`    … y ${mine.length - 10} más (-v para verlos)`));
        }
        if (hits.length) console.log(c.dim(`\n  Para arrancarlas con la granja: arnes jardin arrancar <id>`));
        return hits.length && values["exit-code"] ? 2 : 0;
      }
      if (sub === "arrancar") {
        const w = h.weeds.find((x) => x.id === id);
        if (!w) throw new HarnessError(`uso: arnes jardin arrancar <id> (${h.weeds.map((x) => x.id).join(", ")})`);
        const mine = hits.filter((x) => x.weed === w.id);
        if (!mine.length) {
          console.log(`${c.green("✓")} ${w.id}: no aparece en el repo`);
          return 0;
        }
        const bin = granjaBin();
        if (!bin) throw new HarnessError("no encuentro `granja`: instálala con install.ps1 o `cargo install --path granja`");
        const r = spawnSync(bin, ["-C", root, "run", weedTask(w, mine)], { stdio: "inherit" });
        return r.status ?? 1;
      }
      throw new HarnessError("uso: arnes jardin [revisar] [--exit-code] [--desde <rama>] | arrancar <id>");
    }

    case "ui": {
      const port = values.port ? Number(values.port) : 4317;
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new HarnessError(`puerto inválido: ${values.port}`);
      void startUi({ repo: findRepoRoot(cwd) ?? undefined, port }).then(({ url }) => {
        console.log(`${c.green("✓")} arnes ui en ${c.bold(url)} ${c.dim("(Ctrl+C para cerrar)")}`);
        if (values.open) openBrowser(url);
      }, (e: NodeJS.ErrnoException) => {
        console.error(c.red(e.code === "EADDRINUSE" ? `el puerto ${port} está ocupado: usa --port <n>` : String(e)));
        process.exitCode = 1;
      });
      return 0;
    }

    case "doctor": {
      let problems = 0;
      console.log(c.bold("Agentes instalados"));
      for (const a of Object.values(ADAPTERS)) {
        const found = a.binaries.map(which).find(Boolean);
        console.log(`  ${found ? c.green("✓") : c.dim("·")} ${a.name.padEnd(20)} ${c.dim(found ?? "no encontrado")}`);
      }
      if (existsSync(join(arnesHome(), "arnes.yaml"))) {
        console.log(c.bold("\nConfig global (~/.arnes)"));
        if (printGlobalHealth(globalHealth())) problems++;
      }
      const root = findRepoRoot(cwd);
      if (!root) {
        console.log(c.yellow(`\nNo hay ${HARNESS_DIR}/ en este repo.`));
        return 0;
      }
      console.log(c.bold("\nConfiguración"));
      const out = build(root, only);
      console.log(`  ${c.green("✓")} válida · capas: ${out.harness.layers.join(" → ")}`);
      console.log(
        c.dim(
          `    ${out.harness.rules.length} reglas · ${out.harness.skills.length} skills · ${out.harness.agents.length} agentes · ` +
            `${out.harness.commands.length} comandos · ${out.harness.mcp.length} MCP · ${out.harness.hooks.length} hooks`,
        ),
      );
      const warnings = budgetWarnings(out.harness, out.files);
      console.log(c.bold("\nPresupuesto de contexto"));
      if (!warnings.length) console.log(`  ${c.green("✓")} dentro de lo recomendado`);
      for (const w of warnings) {
        problems++;
        console.log(`  ${c.yellow("!")} ${w}`);
      }
      return problems && values["exit-code"] ? 2 : 0;
    }

    case "profile": {
      const [sub, name] = rest;
      if (sub === "list" || !sub) {
        const all = listProfiles();
        if (!all.length) console.log(c.dim("(sin perfiles)"));
        for (const p of all) {
          const where = p.bundled ? "repo de arnes (se versiona)" : "solo esta máquina";
          console.log(`${p.name.padEnd(20)} ${c.dim(where.padEnd(28))} ${c.dim(p.dir)}`);
        }
        return 0;
      }
      if (sub === "new" && name) {
        // Por defecto en el repo de arnes (viaja contigo); --local para solo esta máquina.
        const dir = values.local ? profilesDir() : bundledProfilesDir();
        const dest = join(dir, name);
        if (findProfile(name)) throw new HarnessError(`el perfil ${name} ya existe`);
        mkdirSync(dir, { recursive: true });
        cpSync(join(TEMPLATES, "profile"), dest, { recursive: true });
        console.log(`${c.green("✓")} perfil creado en ${dest}`);
        return 0;
      }
      throw new HarnessError("uso: arnes profile list | new <nombre>");
    }

    case "add": {
      const spec = rest[0];
      if (!spec) throw new HarnessError("uso: arnes add <owner/repo|url> [--skill a,b] [--profile p] [--list]");
      if (values.list) {
        const info = listSource(spec);
        console.log(c.bold(`${info.key}`) + c.dim(` @ ${info.commit.slice(0, 7)} · licencia: ${info.license ?? "?"}`));
        for (const s of info.skills) {
          const mark = s.error ? c.red("✗") : c.green("•");
          console.log(`  ${mark} ${s.name.padEnd(34)} ${c.dim(s.error ?? truncate(s.description, 90))}`);
        }
        return 0;
      }
      const { dir, label, profile } = layerTarget(cwd, values.profile?.[0], values.global);
      const only = (values.skill ?? []).flatMap((x) => x.split(",")).filter(Boolean);
      // En perfiles no se versionan las skills de terceros (se restauran con update).
      printAdd(addFromSource(dir, spec, { only, force: values.force, vendor: !profile }), label);
      return 0;
    }

    case "update": {
      const { dir, label } = layerTarget(cwd, values.profile?.[0], values.global);
      const results = updateSources(dir, rest[0], values.force);
      if (!results.length) console.log(c.dim("(no hay orígenes importados)"));
      for (const r of results) printAdd(r, label);
      return 0;
    }

    case "import": {
      const split = (v?: string[]) => (v ?? []).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean);
      const g = values.global;
      const root = g ? globalRoot() : requireRoot(cwd);
      const stateDir = g ? arnesHome() : join(root, HARNESS_DIR);
      const profile = values.profile?.[0];
      if (g && !profile && !existsSync(join(arnesHome(), "arnes.yaml"))) {
        throw new HarnessError("no hay config global: ejecuta `arnes global init` primero");
      }
      const dest = profile ? layerTarget(cwd, profile) : g ? { dir: arnesHome(), label: "~/.arnes (global)" } : layerTarget(cwd);
      const harness = profile ? undefined : g ? loadGlobalHarness() : loadHarness(root);
      const cands = discoverImports({ root, scope: g ? "user" : "repo", stateDir, layerDir: dest.dir, harness, from: split(values.from) });
      const chosen = selectImports(cands, { only: split(values.only), skip: split(values.skip), rules: values.rules, force: values.force });
      printImports(cands, chosen, values.verbose);
      if (!chosen.length) {
        console.log(c.dim("\nnada que importar"));
        return 0;
      }
      if (values["dry-run"]) {
        console.log(c.dim(`\n(simulación: se importarían ${chosen.length} a ${dest.label})`));
        return 0;
      }
      applyImports(dest.dir, chosen);
      console.log(`\n${c.green("✓")} ${chosen.length} importado(s) a ${dest.label}`);
      console.log(c.dim(`  Ejecuta \`arnes sync${g ? " --global" : ""}\` para llevarlos a todas tus IAs.`));
      return 0;
    }

    case "sources": {
      const { dir, label } = layerTarget(cwd, values.profile?.[0]);
      const { sources } = readSources(dir);
      const entries = Object.entries(sources);
      if (!entries.length) console.log(c.dim(`(sin orígenes en ${label})`));
      for (const [k, r] of entries) {
        console.log(`${c.bold(k)} ${c.dim(`@ ${r.commit.slice(0, 7)} · ${r.license ?? "?"} · ${r.updated}`)}`);
        console.log(c.dim(`  ${Object.keys(r.skills).join(", ")}`));
      }
      return 0;
    }

    default:
      throw new HarnessError(`comando desconocido: ${cmd}\n\n${HELP}`);
  }
}

function truncate(s: string, n: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

/** Capa destino: perfil global (--profile) o el .arnes del repo actual. */
function layerTarget(cwd: string, profile?: string, global?: boolean): { dir: string; label: string; profile?: boolean } {
  if (profile) {
    return { dir: findProfile(profile) ?? join(bundledProfilesDir(), profile), label: `perfil ${profile}`, profile: true };
  }
  if (global) {
    if (!existsSync(join(arnesHome(), "arnes.yaml"))) {
      throw new HarnessError("no hay config global: ejecuta `arnes global init` primero");
    }
    return { dir: arnesHome(), label: "~/.arnes (global)" };
  }
  const root = requireRoot(cwd);
  return { dir: join(root, HARNESS_DIR), label: `${HARNESS_DIR}/ del repo` };
}

function printImports(cands: ImportCandidate[], chosen: ImportCandidate[], verbose = false): void {
  const pick = new Set(chosen);
  const label: Record<ImportCandidate["status"], string> = {
    new: c.green("+"),
    optional: c.dim("·"),
    exists: c.yellow("≈"),
    inherited: c.dim("="),
    generated: c.dim("="),
    invalid: c.red("✗"),
  };
  const hint: Partial<Record<ImportCandidate["status"], string>> = {
    optional: "regla: solo con --rules o --only",
    exists: "ya existe (--force para reemplazar)",
    inherited: "",
  };
  for (const x of cands) {
    if (!verbose && x.status === "generated") continue;
    const mark = pick.has(x) ? c.green("+") : label[x.status];
    const why = [x.note, pick.has(x) ? "" : hint[x.status]].filter(Boolean).join(" · ");
    console.log(`  ${mark} ${x.kind.padEnd(7)} ${x.id.padEnd(34)} ${c.dim(x.origins.join(", "))}${why ? c.dim(" — " + why) : ""}`);
  }
  const hidden = cands.filter((x) => x.status === "generated").length;
  if (hidden && !verbose) console.log(c.dim(`  (${hidden} generado(s) por arnes o ya importado(s) — -v para verlos)`));
}

function printAdd(r: AddResult, label: string): void {
  console.log(c.bold(`${r.key}`) + c.dim(` @ ${r.commit.slice(0, 7)} · licencia: ${r.license ?? "?"} → ${label}`));
  for (const s of r.added) console.log(`  ${c.green("+")} ${s.name}`);
  for (const s of r.skipped) console.log(`  ${c.yellow("·")} ${s.name} ${c.dim("— " + s.reason)}`);
  const withScripts = r.added.filter((s) => s.scripts.length);
  if (withScripts.length) {
    console.log(
      c.yellow(`\n  Revisa antes de usar: ${withScripts.length} skill(s) traen scripts que la IA podría ejecutar:`),
    );
    for (const s of withScripts) {
      const shown = s.scripts.length > 6 ? `${s.scripts.slice(0, 5).join(", ")} … (+${s.scripts.length - 5})` : s.scripts.join(", ");
      console.log(c.dim(`    ${s.name}: ${shown}`));
    }
  }
  if (r.added.length) {
    const cmd = label.includes("global") ? "arnes sync --global" : "arnes sync";
    console.log(c.dim(`\n  Ejecuta \`${cmd}\` para generarlas en cada IA.`));
  }
}

/** Imprime el estado de ~/.arnes. Devuelve true si algo está desactualizado. */
function printGlobalHealth(h: GlobalHealth): boolean {
  const warn = (s: string) => console.log(`  ${c.yellow("!")} ${s}`);
  if (h.pending.length) warn(`${h.pending.length} archivo(s) de tus IAs desactualizados: ejecuta \`arnes sync --global\``);
  const g = h.git;
  if (!g) warn("~/.arnes no está en git: si pierdes la máquina, pierdes tu config (súbela a un repo privado)");
  else {
    if (g.behind) warn(`hay ${g.behind} commit(s) nuevos en el remoto: \`git -C ~/.arnes pull\` y luego \`arnes sync --global\``);
    if (g.dirty.length) warn(`${g.dirty.length} cambio(s) sin commitear en ~/.arnes: ${g.dirty.slice(0, 5).join(", ")}`);
    if (g.ahead) warn(`${g.ahead} commit(s) sin subir: \`git -C ~/.arnes push\``);
    if (g.offline) console.log(c.dim("  (no se pudo consultar el remoto)"));
  }
  const stale = !!h.pending.length || !g || !!g.behind || !!g.dirty.length || !!g.ahead;
  if (!stale) console.log(`  ${c.green("✓")} al día`);
  return stale;
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

function which(bin: string): string | undefined {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    return execFileSync(cmd, [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split(/\r?\n/)[0]
      ?.trim();
  } catch {
    return undefined;
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof HarnessError) {
    console.error(c.red("error: ") + e.message);
    process.exitCode = 1;
  } else {
    throw e;
  }
}
