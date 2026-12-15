#!/usr/bin/env node
// Generado por arnes — hook del cerebro. No editar.
//   node arnes-brain.mjs session-start <agente>  -> inyecta el estado actual (tareas en curso)
//   node arnes-brain.mjs stop <agente>           -> recuerda registrar lo aprendido y refresca el índice
// Autónomo: solo necesita Node y git. Si `arnes` está instalado, regenera el índice de AGENTS.md.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [event = "stop", agent = "claude"] = process.argv.slice(2);
const BRAIN = ".arnes/brain";
// Archivos generados por arnes: cambiarlos no cuenta como "desarrollo".
const GENERATED = /^(AGENTS\.md|CLAUDE\.md|opencode\.json|\.mcp\.json|\.arnes\/|\.claude\/|\.codex\/|\.opencode\/|\.cursor\/|\.agents\/|\.github\/(agents|instructions|hooks)\/)/;

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

function git(args) {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function changedFiles() {
  return git(["status", "--porcelain", "-uall"])
    .split("\n")
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^"|"$/g, "").replace(/\\/g, "/"));
}

function refreshIndex() {
  // Silencioso y opcional: si arnes no está instalado, no pasa nada.
  spawnSync("arnes", ["sync", "--quiet"], { stdio: "ignore", shell: process.platform === "win32", timeout: 30000 });
}

const input = readStdin();
// Fuera de un proyecto con cerebro (p. ej. hooks globales) no hace nada.
if (!existsSync(BRAIN)) process.exit(0);

const STATE = join(".arnes", ".state");
const SESSION_STAMP = join(STATE, `session-${agent}`);

function mtime(f) {
  try {
    return statSync(f).mtimeMs;
  } catch {
    return 0;
  }
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

if (event === "session-start") {
  // Marca de inicio: al cerrar se compara qué cambió DURANTE esta sesión.
  try {
    mkdirSync(STATE, { recursive: true });
    writeFileSync(SESSION_STAMP, String(Date.now()));
  } catch {
    /* sin permisos: el cierre usa git status como respaldo */
  }
  const file = join(BRAIN, "progreso.json");
  if (!existsSync(file)) process.exit(0);
  try {
    const tasks = (JSON.parse(readFileSync(file, "utf8")).tasks || []).filter((t) => t.status !== "done");
    if (tasks.length) {
      const lines = tasks.slice(0, 10).map((t) => `- [${t.status}] ${t.title}${t.notes ? " — " + t.notes : ""}`);
      process.stdout.write(
        `Estado del cerebro (.arnes/brain/progreso.json), tareas abiertas:\n${lines.join("\n")}\n` +
          `Revisa el índice del cerebro en AGENTS.md antes de empezar.\n`,
      );
    }
  } catch {
    /* progreso.json inválido: arnes brain lint lo reporta */
  }
  process.exit(0);
}

if (event === "stop") {
  if (input.stop_hook_active) process.exit(0); // evita bucles: solo se recuerda una vez
  const since = Number(existsSync(SESSION_STAMP) ? readFileSync(SESSION_STAMP, "utf8") : 0) || 0;
  const files = changedFiles();
  // Con marca de sesión: solo cuenta lo modificado en esta sesión. Sin ella: git status.
  const codeFiles = files.filter((f) => !GENERATED.test(f) && (!since || mtime(f) >= since));
  const brainChanged = since
    ? walk(BRAIN).some((f) => mtime(f) >= since)
    : files.some((f) => f.startsWith(BRAIN + "/"));
  const codeChanged = codeFiles.length > 0;

  if (brainChanged) refreshIndex();
  if (!codeChanged || brainChanged) process.exit(0);

  // Recordar una sola vez por conjunto de cambios.
  const stateDir = STATE;
  const stamp = join(stateDir, "brain-reminder");
  const hash = createHash("sha1").update(codeFiles.sort().join("\n")).digest("hex");
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === hash) process.exit(0);
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(stamp, hash);
  } catch {
    /* sin permisos de escritura: igual recordamos */
  }

  const msg =
    "Cerebro: hubo cambios de código y no se registró nada en .arnes/brain/. Si en esta tarea hubo una " +
    "decisión, una lección no obvia, una duda que el usuario respondió, un avance de tareas o un módulo " +
    "nuevo para el mapa, regístralo ahora con el skill `cerebro` (sin preguntar). Si no hay nada " +
    "relevante, termina sin registrar.";
  if (agent === "claude" || agent === "codex") {
    process.stderr.write(msg);
    process.exit(2);
  }
  process.exit(0);
}
