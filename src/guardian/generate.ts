// Genera los artefactos del guardián: un script autónomo (sin dependencias, solo
// Node) para los agentes con hooks de shell, y un plugin para OpenCode.
import { readFileSync } from "node:fs";
import type { GuardRule, Weed } from "../core/schema.ts";

const RUNTIME_URL = new URL("./runtime.mjs", import.meta.url);

function runtimeSource(): string {
  return readFileSync(RUNTIME_URL, "utf8").replace(/^export function /gm, "function ");
}

const HEADER = `// Generado por arnes — guardián de operaciones destructivas. No editar:
// configúralo en .arnes/arnes.yaml (guardian.*) y las malas hierbas en .arnes/jardin/*.md.`;

function data(rules: GuardRule[], allow: string[], weeds: Weed[]): string {
  const compact = rules.map(({ id, category, pattern, reason }) => ({ id, category, pattern, reason }));
  const garden = weeds.map(({ id, title, pattern, flags, globs, exclude, fix }) => ({ id, title, pattern, flags, globs, exclude, fix }));
  return (
    `const RULES = ${JSON.stringify(compact, null, 1)};\nconst ALLOW = ${JSON.stringify(allow)};\n` +
    `const WEEDS = ${JSON.stringify(garden, null, 1)};`
  );
}

/**
 * Opciones de las malas hierbas en los scripts generados: globs sobre la ruta dentro del repo
 * (la IA corre en la raíz) y solo bloquea lo nuevo (lo que el archivo ya tenía no cuenta).
 */
const WEED_OPTS = `const WEED_OPTS = {
  cwd: process.cwd(),
  prior: (p) => {
    try {
      return readFileSync(resolve(process.cwd(), p), "utf8");
    } catch {
      return ""; // archivo nuevo: todo es nuevo
    }
  },
};`;

/** Script para hooks: `node arnes-guardian.mjs <agente>` con el JSON del agente por stdin. */
export function guardianScript(rules: GuardRule[], allow: string[], weeds: Weed[] = []): string {
  return `#!/usr/bin/env node
${HEADER}
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
${data(rules, allow, weeds)}
${WEED_OPTS}

${runtimeSource()}
const agent = process.argv[2] || "claude";

/** Anota la acción para la planta de la interfaz. Nunca frena el trabajo si falla. */
function record(input, hit, weed) {
  try {
    const ev = activityEvent(agent, input, hit, weed, Date.now());
    if (!ev.session) ev.session = "p" + process.ppid;
    const dir = process.env.ARNES_ACTIVIDAD || join(homedir(), ".arnes", ".state", "actividad");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, (agent + "-" + ev.session).replace(/[^\\w.-]/g, "_") + ".jsonl");
    const line = JSON.stringify(ev) + "\\n";
    let big = false;
    try { big = statSync(file).size > 512 * 1024; } catch { /* aún no existe: se crea abajo */ }
    if (big) writeFileSync(file, line); else appendFileSync(file, line);
  } catch { /* anotar la actividad es opcional: nunca debe impedir que el hook decida */ }
}
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (raw += d));
process.stdin.on("end", () => {
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch {
    process.exit(0);
  }
  try {
    const hit = findViolation(collectTexts(input), RULES, ALLOW);
    const weed = hit ? null : findWeed(collectWrites(input), WEEDS, WEED_OPTS);
    record(input, hit, weed);
    if (!hit && !weed) process.exit(0);
    const r = blockResponse(agent, hit, weed && weedMessage(weed));
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    process.exitCode = r.code;
  } catch (e) {
    // Un fallo interno del guardián no debe frenar todo el trabajo.
    process.stderr.write("arnes-guardian: error interno (" + (e && e.message) + "), se permite la acción");
    process.exitCode = 0;
  }
});
`;
}

/**
 * Plugin de OpenCode. Formato verificado en vivo con OpenCode 2.4:
 *   - 2.x: `export default { id, setup(ctx) }`. `ctx.permission.hook("evaluate")` recibe
 *     `{ action, resources: [comando], effect }`, y poner effect = "deny" bloquea (igual que
 *     OpenCode internamente). `ctx.tool.hook("execute.before")` sirve de respaldo.
 *   - 1.x: `server` devuelve hooks clásicos (`tool.execute.before` lanza un error para bloquear).
 */
export function guardianOpencodePlugin(rules: GuardRule[], allow: string[], weeds: Weed[] = []): string {
  // OpenCode carga los exports como plugins: el runtime va sin exports.
  return `${HEADER}
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
${data(rules, allow, weeds)}
${WEED_OPTS}

${runtimeSource()}
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

// OpenCode 1.x
export const ArnesGuardian = async () => ({
  "tool.execute.before": async (input, output) => {
    const hit = findViolation(collectTexts({ args: output && output.args }), RULES, ALLOW);
    if (hit) throw new Error(blockMessage(hit));
    const weed = findWeed(collectWrites({ args: output && output.args }), WEEDS, WEED_OPTS);
    if (weed) throw new Error(weedMessage(weed));
  },
});

// OpenCode 2.x
export default {
  id: "arnes-guardian",
  server: ArnesGuardian,
  setup: async (ctx) => {
    const regs = [];
    try {
      if (ctx && ctx.permission && typeof ctx.permission.hook === "function") {
        regs.push(
          await ctx.permission.hook("evaluate", async (req) => {
            const hit = findViolation(strings(req && req.resources), RULES, ALLOW);
            if (hit) {
              req.effect = "deny";
              req.message = blockMessage(hit);
            }
          }),
        );
      }
      if (ctx && ctx.tool && typeof ctx.tool.hook === "function") {
        regs.push(
          await ctx.tool.hook("execute.before", async (req) => {
            const hit = findViolation(collectTexts({ input: req && req.input }), RULES, ALLOW);
            if (hit) throw new Error(blockMessage(hit));
            const weed = findWeed(collectWrites({ input: req && req.input }), WEEDS, WEED_OPTS);
            if (weed) throw new Error(weedMessage(weed));
          }),
        );
      }
    } catch (e) {
      console.warn("[arnes-guardian] no se pudo registrar:", e && e.message);
    }
    return async () => {
      for (const r of regs) {
        try {
          await (r && r.dispose && r.dispose());
        } catch { /* al cerrar, un plugin que falla no debe impedir soltar los demás */ }
      }
    };
  },
};
`;
}
