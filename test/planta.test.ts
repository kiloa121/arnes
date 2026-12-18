import assert from "node:assert/strict";
import { test } from "node:test";
import { activity, describeTool } from "../src/ui/planta.ts";

const ev = (o: unknown) => JSON.stringify(o);
const use = (id: string, name: string, input: unknown, parent: string | null = null) =>
  ev({ type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string, content: string, parent: string | null = null, is_error = false) =>
  ev({ type: "user", parent_tool_use_id: parent, message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });

test("cada herramienta dice qué tipo de trabajo es", () => {
  assert.equal(describeTool("Edit", { file_path: "src/Alert/AlertService.cs" }).kind, "programa");
  assert.equal(describeTool("Edit", { file_path: "src/Alert/AlertService.cs" }).doing, "escribe AlertService.cs");
  assert.equal(describeTool("Bash", { command: "dotnet test" }).kind, "prueba");
  assert.equal(describeTool("Bash", { command: "npm run check" }).kind, "prueba");
  assert.equal(describeTool("Bash", { command: "git status" }).kind, "programa");
  assert.equal(describeTool("Read", { file_path: "docs/x.md" }).kind, "investiga");
  assert.equal(describeTool("WebFetch", { url: "https://learn.microsoft.com/x" }).kind, "investiga");
  assert.equal(describeTool("Agent", { description: "contar archivos" }).kind, "dirige");
});

test("el log de Claude da actividad, sub-agentes y pausas del guardián", () => {
  const log = [
    ev({ type: "system", subtype: "init" }),
    use("t1", "Read", { file_path: "src/a.ts" }),
    result("t1", "..."),
    use("s1", "Agent", { description: "buscar SMTP en Azure", subagent_type: "Explore", prompt: "..." }),
    use("x1", "WebFetch", { url: "https://learn.microsoft.com/azure/communication" }, "s1"),
    use("t2", "Edit", { file_path: "src/AlertService.cs" }),
    result("t2", "ok"),
    use("t3", "Bash", { command: "az group create -n rg -l eastus" }),
    result("t3", "PreToolUse:Bash hook error: [node g.mjs claude]: EN PAUSA por el guardián de arnes (cloud-change): crear o cambiar recursos en la nube.\nComando: az group create -n rg -l eastus\nCrear…", null, true),
  ].join("\n");

  const a = activity(log);
  assert.equal(a.main.state, "pausa");
  assert.equal(a.main.pause?.rule, "cloud-change");
  assert.equal(a.main.pause?.command, "az group create -n rg -l eastus");
  assert.equal(a.subagents.length, 1);
  const sub = a.subagents[0]!;
  assert.equal(sub.kind, "investiga");
  assert.equal(sub.name, "buscar SMTP en Azure");
  assert.match(sub.doing, /learn\.microsoft\.com/);
  assert.ok(a.main.lines.length <= 4 && a.main.lines.at(-1)!.includes("az group create"));

  // Cuando el sub-agente devuelve su resultado, deja la planta; si la IA sigue, sale de la pausa.
  const later = log + "\n" + result("s1", "listo") + "\n" + use("t4", "Edit", { file_path: "src/b.ts" });
  const b = activity(later);
  assert.equal(b.subagents.length, 0);
  assert.equal(b.main.state, "trabaja");
  assert.equal(b.main.kind, "programa");
  assert.equal(b.pauses.length, 1, "la pausa queda registrada aunque siga trabajando");
});

test("una IA de texto (Copilot, Cursor) muestra sus últimas líneas", () => {
  const a = activity("Leyendo el repo…\n\nEditando src/x.ts\n");
  assert.equal(a.main.doing, "Editando src/x.ts");
  assert.deepEqual(a.main.lines, ["Leyendo el repo…", "Editando src/x.ts"]);
  assert.equal(a.subagents.length, 0);
});

test("planta(repo): una tarea en marcha aparece con su actividad y sus sub-agentes", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { planta } = await import("../src/ui/planta.ts");
  const repo = mkdtempSync(join(tmpdir(), "arnes-planta-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const lote = join(repo, ".git", "granja", "lotes", "1797000000");
  mkdirSync(lote, { recursive: true });
  const log = join(repo, ".git", "granja", "run-1", "1-implementa.log");
  mkdirSync(join(log, ".."), { recursive: true });
  writeFileSync(log, [use("s1", "Agent", { description: "leer docs", subagent_type: "Explore" }), use("t1", "Edit", { file_path: "a.cs" })].join("\n"));
  writeFileSync(join(lote, "tarea-1.txt"), "Alertas por correo");
  writeFileSync(join(lote, "resultado-1.estado"), `implementa\nclaude:sonnet\n${log}`);

  const p = planta(repo);
  assert.equal(p.actors.length, 2);
  const [main, sub] = p.actors as [(typeof p.actors)[0], (typeof p.actors)[0]];
  assert.equal(main.agent, "claude");
  assert.equal(main.kind, "programa");
  assert.equal(main.doing, "escribe a.cs");
  assert.equal(sub.parent, main.id);
  assert.equal(sub.kind, "investiga");
  assert.ok(!p.idle.includes("claude"), "quien trabaja no sale como libre");
});
