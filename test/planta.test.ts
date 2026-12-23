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
  assert.equal(describeTool("Bash", { command: 'cd "C:/x y" && cd sub; npm test' }).line, "▶ npm test");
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

test("planta(repo): la auditoría de dependencias sale como paso de comando, no como una IA", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { planta } = await import("../src/ui/planta.ts");
  const repo = mkdtempSync(join(tmpdir(), "arnes-planta-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const lote = join(repo, ".git", "granja", "lotes", "1797000001");
  mkdirSync(lote, { recursive: true });
  writeFileSync(join(lote, "tarea-1.txt"), "Alertas por correo");
  writeFileSync(join(lote, "resultado-1.estado"), "audita\nnpm audit --audit-level=high\n");
  const [actor] = planta(repo).actors;
  assert.equal(actor?.agent, "auditoría");
  assert.equal(actor?.kind, "prueba");
  assert.equal(actor?.doing, "audita: npm audit --audit-level=high");

  // El flujo de QA en el navegador de Orca también es un paso sin IA.
  writeFileSync(join(lote, "resultado-1.estado"), "flujo\nnavegador de Orca\n");
  const [flujo] = planta(repo).actors;
  assert.deepEqual([flujo?.agent, flujo?.kind], ["navegador", "prueba"]);
});

test("sesiones de cualquier IA: las de este repo salen en la planta, el resto solo se cuentan", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { sessions } = await import("../src/ui/planta.ts");
  const root = mkdtempSync(join(tmpdir(), "arnes-ses-"));
  const repo = join(root, "proyecto");
  mkdirSync(join(repo, "src"), { recursive: true });
  const dir = join(root, "actividad");
  mkdirSync(dir);
  const now = Date.now();
  const line = (o: object) => JSON.stringify(o) + "\n";

  // Cursor en una subcarpeta del repo: el guardián lo paró.
  writeFileSync(join(dir, "cursor-c1.jsonl"),
    line({ t: now - 5000, agent: "cursor", session: "c1", cwd: join(repo, "src"), tool: "Read", input: { file_path: "a.ts" } }) +
    line({ t: now - 1000, agent: "cursor", session: "c1", cwd: join(repo, "src"), tool: "Bash", input: { command: "az sql db delete -n x" }, pause: { rule: "azure-destroy", command: "az sql db delete -n x", text: "BLOQUEADO…" } }));
  // Claude con transcript: de ahí salen el detalle y los sub-agentes; lleva un rato quieto.
  const transcript = join(root, "t.jsonl");
  writeFileSync(transcript, [use("s1", "Agent", { description: "revisar diff", subagent_type: "code-reviewer" }), use("e1", "Edit", { file_path: "b.ts" })].join("\n"));
  writeFileSync(join(dir, "claude-x.jsonl"), line({ t: now - 60_000, agent: "claude", session: "x", cwd: repo, tool: "Edit", input: {}, transcript }));
  // Copilot en otro proyecto, y una sesión vieja que ya no cuenta.
  writeFileSync(join(dir, "copilot-p9.jsonl"), line({ t: now, agent: "copilot", session: "p9", cwd: join(root, "otro"), tool: "Bash", input: { command: "ls" } }));
  writeFileSync(join(dir, "claude-vieja.jsonl"), line({ t: now - 3600_000, agent: "claude", session: "vieja", cwd: repo, tool: "Read", input: {} }));

  process.env.ARNES_ACTIVIDAD = dir;
  try {
    const transcriptAge = now - 60_000;
    const { utimesSync } = await import("node:fs");
    utimesSync(transcript, transcriptAge / 1000, transcriptAge / 1000);
    const { here, elsewhere } = sessions(repo, now);
    const cursor = here.find((a) => a.agent === "cursor")!;
    assert.equal(cursor.state, "pausa");
    assert.equal(cursor.origin, "sesion");
    assert.equal(cursor.pauses[0]?.rule, "azure-destroy");
    const claude = here.find((a) => a.agent === "claude")!;
    assert.equal(claude.state, "espera", "sin actividad hace un minuto: espera");
    assert.equal(claude.kind, "programa");
    const sub = here.find((a) => a.parent === claude.id)!;
    assert.equal(sub.kind, "prueba");
    assert.ok(!here.some((a) => a.id.includes("vieja")));
    assert.deepEqual(elsewhere.map((e) => e.agent), ["copilot"]);
  } finally {
    delete process.env.ARNES_ACTIVIDAD;
  }
});
