// Genera los artefactos del guardián: un script autónomo (sin dependencias, solo
// Node) para los agentes con hooks de shell, y un plugin para OpenCode.
import { readFileSync } from "node:fs";
import type { GuardRule } from "../core/schema.ts";

const RUNTIME_URL = new URL("./runtime.mjs", import.meta.url);

function runtimeSource(): string {
  return readFileSync(RUNTIME_URL, "utf8").replace(/^export function /gm, "function ");
}

const HEADER = `// Generado por arnes — guardián de operaciones destructivas. No editar:
// configúralo en .arnes/arnes.yaml (guardian.block / guardian.allow / guardian.disable).`;

function data(rules: GuardRule[], allow: string[]): string {
  const compact = rules.map(({ id, pattern, reason }) => ({ id, pattern, reason }));
  return `const RULES = ${JSON.stringify(compact, null, 1)};\nconst ALLOW = ${JSON.stringify(allow)};`;
}

/** Script para hooks: `node arnes-guardian.mjs <agente>` con el JSON del agente por stdin. */
export function guardianScript(rules: GuardRule[], allow: string[]): string {
  return `#!/usr/bin/env node
${HEADER}
${data(rules, allow)}

${runtimeSource()}
const agent = process.argv[2] || "claude";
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
    if (!hit) process.exit(0);
    const r = blockResponse(agent, hit);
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
export function guardianOpencodePlugin(rules: GuardRule[], allow: string[]): string {
  // OpenCode carga los exports como plugins: el runtime va sin exports.
  return `${HEADER}
${data(rules, allow)}

${runtimeSource()}
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

// OpenCode 1.x
export const ArnesGuardian = async () => ({
  "tool.execute.before": async (input, output) => {
    const hit = findViolation(collectTexts({ args: output && output.args }), RULES, ALLOW);
    if (hit) throw new Error(blockMessage(hit));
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
        } catch {}
      }
    };
  },
};
`;
}
