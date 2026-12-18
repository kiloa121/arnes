import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { guardianOpencodePlugin, guardianScript } from "../src/guardian/generate.ts";
import { BUILTIN_RULES, effectiveRules } from "../src/guardian/rules.ts";
// @ts-ignore: runtime en JS puro
import { blockMessage, collectTexts, findViolation } from "../src/guardian/runtime.mjs";

const BLOCK = [
  "git push --force origin main",
  "git push -f",
  "git push origin +main",
  "git reset --hard HEAD~3",
  "git clean -fdx",
  "git checkout -- .",
  "git push origin --delete main",
  "git branch -D master",
  "rm -rf /",
  "rm -rf ~",
  "rm -rf .",
  "rm -rf *",
  'rm -rf "/"',
  "sudo rm -rf --no-preserve-root /",
  "Remove-Item -Recurse -Force C:\\",
  "Remove-Item C:\\ -Recurse -Force",
  "rd /s /q C:\\",
  "format C:",
  "dd if=/dev/zero of=/dev/sda",
  "psql -c 'DROP DATABASE prod'",
  "DROP TABLE users",
  "drop schema public cascade",
  "DELETE FROM users;",
  "UPDATE users SET admin = true;",
  "TRUNCATE TABLE orders",
  "dotnet ef database drop --force",
  "npx prisma migrate reset",
  "npx prisma db push --accept-data-loss",
  "rails db:drop",
  "php artisan migrate:fresh",
  "redis-cli FLUSHALL",
  "mongosh --eval 'db.dropDatabase()'",
  "terraform destroy -auto-approve",
  "kubectl delete namespace prod",
  "az group delete -n rg-prod --yes",
  "aws s3 rb s3://bucket --force",
  "docker system prune -a --volumes",
  "gh repo delete kiloa121/x --yes",
  "npm unpublish mi-paquete",
  // Azure: borrar recursos o datos
  "az sql db delete -g rg -s srv -n db --yes",
  "az cosmosdb sql database delete -a acc -n db",
  "az storage blob delete-batch -s cont --account-name acc",
  "az keyvault purge --name kv",
  "az webapp delete -g rg -n app",
  "az rest --method delete --url https://management.azure.com/x",
  "azd down --purge --force",
  "az deployment group create -g rg -f main.bicep --mode Complete",
];

/** Crear o cambiar recursos en la nube: se bloquea para que la IA explique y pida permiso. */
const CLOUD = [
  "az group create -n rg-nuevo -l eastus",
  "az sql server create -g rg -n srv -u admin -p x",
  "az webapp up --name app",
  "az deployment group create -g rg -f main.bicep",
  "az ad sp create-for-rbac --name ci",
  "az keyvault secret set --vault-name kv -n x --value y",
  "az webapp config appsettings set -g rg -n app --settings A=1",
  "az aks scale -g rg -n aks --node-count 5",
  "az webapp restart -g rg -n app",
  "azd up",
  "azd provision",
  "terraform apply -auto-approve",
];

const ALLOW = [
  "git push --force-with-lease",
  "git push -u origin feature/x",
  "git push --follow-tags",
  "git push origin --delete feature/vieja",
  "git reset --soft HEAD~1",
  "git checkout -b nueva",
  "git checkout -- src/a.ts",
  "git clean -n",
  "rm -rf node_modules",
  "rm -rf ./dist",
  "rm -rf build/*",
  "Remove-Item -Recurse -Force .\\bin",
  "DELETE FROM users WHERE id = 3;",
  "UPDATE users SET admin = true WHERE id = 1;",
  "SELECT * FROM orders",
  "dotnet ef database update",
  "npx prisma migrate dev",
  "terraform plan",
  "kubectl get pods",
  "docker compose up -d",
  "npm test",
  // Azure: mirar está permitido
  "az group list -o table",
  "az webapp show -g rg -n app",
  "az sql db list -g rg -s srv",
  "az monitor activity-log list --resource-group rg",
  "az webapp log tail -g rg -n app",
  "az deployment group what-if -g rg -f main.bicep",
  "az account set --subscription dev",
  "az login",
  "az extension add --name containerapp",
  "az bicep build -f main.bicep",
  "azd env list",
];

test("bloquea operaciones destructivas", () => {
  for (const cmd of BLOCK) assert.ok(findViolation([cmd], BUILTIN_RULES, []), `debió bloquear: ${cmd}`);
});

test("crear o cambiar recursos en la nube exige explicar y pedir permiso", () => {
  for (const cmd of CLOUD) {
    const hit = findViolation([cmd], BUILTIN_RULES, []);
    assert.equal(hit?.rule.id, "cloud-change", `debió pedir permiso: ${cmd} (${hit?.rule.id})`);
    assert.match(blockMessage(hit!), /costo/);
  }
});

test("permite las variantes seguras", () => {
  for (const cmd of ALLOW) {
    const hit = findViolation([cmd], BUILTIN_RULES, []);
    assert.equal(hit, null, `no debió bloquear: ${cmd} (${hit?.rule.id})`);
  }
});

test("ignora texto que es dato (heredocs a archivos, mensajes de commit), pero no lo que se ejecuta", () => {
  const writeDoc = "python - <<'EOF'\nopen('README.md','w').write('usa git push -f con cuidado')\nEOF";
  const catFile = "cat > docs/x.md <<EOF\nnunca hagas rm -rf /\nDROP TABLE users\nEOF\nnpm test";
  const commit = 'git commit -m "docs: explicar por qué bloqueamos git reset --hard"';
  const commitFile = "git commit -F - <<'EOF'\nfeat: guardián contra DROP DATABASE\nEOF";
  for (const cmd of [writeDoc, catFile, commit, commitFile]) {
    const hit = findViolation([cmd], BUILTIN_RULES, []);
    assert.equal(hit, null, `falso positivo: ${cmd} (${hit?.rule.id})`);
  }

  const toBash = "bash <<'EOF'\ngit reset --hard\nEOF";
  const toPsql = "psql mydb <<SQL\nDROP TABLE users;\nSQL";
  const piped = "cat <<EOF | sh\nrm -rf /\nEOF";
  const after = "cat > x.txt <<EOF\nhola\nEOF\ngit push --force";
  for (const cmd of [toBash, toPsql, piped, after]) {
    assert.ok(findViolation([cmd], BUILTIN_RULES, []), `debió bloquear: ${cmd}`);
  }
});

test("allow, disable y reglas propias", () => {
  const rules = effectiveRules([{ pattern: String.raw`\bkubectl\b.*--context\s+prod`, reason: "prod" }], ["git-reset-hard"]);
  assert.equal(findViolation(["git reset --hard"], rules, []), null);
  assert.equal(findViolation(["kubectl apply -f x --context prod"], rules, [])?.rule.id, "custom-1");
  assert.equal(findViolation(["git push -f"], rules, [String.raw`^git push -f$`]), null);
});

test("extrae comandos del JSON de cada agente, no el contenido de archivos", () => {
  // Claude/Codex
  assert.deepEqual(collectTexts({ tool_name: "Bash", tool_input: { command: "git push -f" } }), ["git push -f"]);
  // Codex con comando en arreglo
  assert.deepEqual(collectTexts({ tool_input: { command: ["bash", "-lc", "rm -rf /"] } }), ["bash -lc rm -rf /"]);
  // Copilot: toolArgs es un string JSON
  assert.deepEqual(collectTexts({ toolName: "bash", toolArgs: '{"command":"git clean -fd"}' }), ["git clean -fd"]);
  // MCP de base de datos
  assert.deepEqual(collectTexts({ tool_input: { sql: "DROP TABLE x" } }), ["DROP TABLE x"]);
  // Escribir una migración NO se revisa
  assert.deepEqual(collectTexts({ tool_name: "Write", tool_input: { content: "DROP TABLE x" } }), []);
});

function runScript(agent: string, payload: unknown, actividad = mkdtempSync(join(tmpdir(), "arnes-act-"))) {
  const dir = mkdtempSync(join(tmpdir(), "arnes-guard-"));
  const file = join(dir, "g.mjs");
  writeFileSync(file, guardianScript(BUILTIN_RULES, []));
  const env = { ...process.env, ARNES_ACTIVIDAD: actividad };
  return spawnSync(process.execPath, [file, agent], { input: JSON.stringify(payload), encoding: "utf8", env });
}

test("el hook anota cada acción para la planta (también las que para)", () => {
  const act = mkdtempSync(join(tmpdir(), "arnes-act-"));
  runScript("claude", { session_id: "abc", cwd: "C:/repo", tool_name: "Read", tool_input: { file_path: "C:/repo/a.ts" }, transcript_path: "C:/t.jsonl" }, act);
  runScript("claude", { session_id: "abc", cwd: "C:/repo", tool_name: "Bash", tool_input: { command: "az group create -n rg" } }, act);
  runScript("copilot", { cwd: "C:/repo", toolName: "bash", toolArgs: '{"command":"npm test"}' }, act);
  const files = readdirSync(act).sort();
  assert.equal(files.length, 2, files.join());
  const claude = readFileSync(join(act, "claude-abc.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(claude[0].tool, "Read");
  assert.equal(claude[0].transcript, "C:/t.jsonl");
  assert.equal(claude[1].pause.rule, "cloud-change");
  const copilot = JSON.parse(readFileSync(join(act, files.find((f) => f.startsWith("copilot-"))!), "utf8"));
  assert.equal(copilot.tool, "Bash");
  assert.equal(copilot.input.command, "npm test");
});

test("script generado responde en el formato de cada agente", () => {
  const bad = { tool_name: "Bash", tool_input: { command: "git reset --hard" } };

  const claude = runScript("claude", bad);
  assert.equal(claude.status, 2);
  assert.match(claude.stderr, /BLOQUEADO.*git-reset-hard/);

  const cursor = runScript("cursor", { command: "git reset --hard" });
  assert.equal(cursor.status, 2);
  assert.equal(JSON.parse(cursor.stdout).permission, "deny");

  const copilot = runScript("copilot", { toolName: "bash", toolArgs: '{"command":"git reset --hard"}' });
  assert.equal(copilot.status, 0);
  assert.equal(JSON.parse(copilot.stdout).permissionDecision, "deny");

  const agy = runScript("antigravity", { toolInput: { command: "git reset --hard" } });
  assert.equal(JSON.parse(agy.stdout).decision, "deny");

  // La categoría viaja al script: la nube pide permiso con costo, no "destructiva".
  const cloud = runScript("claude", { tool_name: "Bash", tool_input: { command: "az group create -n rg -l eastus" } });
  assert.equal(cloud.status, 2);
  assert.match(cloud.stderr, /EN PAUSA.*cloud-change[\s\S]*costo/);

  const ok = runScript("claude", { tool_name: "Bash", tool_input: { command: "npm test" } });
  assert.equal(ok.status, 0);
  assert.equal(ok.stderr, "");

  // JSON inválido: no bloquea (falla abierto)
  const dir = mkdtempSync(join(tmpdir(), "arnes-guard-"));
  writeFileSync(join(dir, "g.mjs"), guardianScript(BUILTIN_RULES, []));
  assert.equal(spawnSync(process.execPath, [join(dir, "g.mjs"), "claude"], { input: "no-json" }).status, 0);
});

test("plugin de OpenCode bloquea lanzando un error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arnes-oc-"));
  const file = join(dir, "arnes-guardian.mjs");
  writeFileSync(file, guardianOpencodePlugin(BUILTIN_RULES, []));
  const mod = await import(new URL(`file:///${file.replace(/\\/g, "/")}`).href);
  assert.deepEqual(Object.keys(mod).sort(), ["ArnesGuardian", "default"], "solo exporta el plugin (1.x y 2.x)");

  // OpenCode 2.x: permission.evaluate -> effect deny
  const registered: Record<string, (r: any) => Promise<void>> = {};
  const ctx = {
    permission: { hook: async (name: string, fn: any) => ((registered["perm:" + name] = fn), { dispose() {} }) },
    tool: { hook: async (name: string, fn: any) => ((registered["tool:" + name] = fn), { dispose() {} }) },
  };
  const dispose = await mod.default.setup(ctx);
  const req = { action: "shell", resources: ["git reset --hard"], effect: "allow" } as any;
  await registered["perm:evaluate"]!(req);
  assert.equal(req.effect, "deny");
  assert.match(req.message, /BLOQUEADO/);
  const safe = { action: "shell", resources: ["git status"], effect: "allow" } as any;
  await registered["perm:evaluate"]!(safe);
  assert.equal(safe.effect, "allow");
  await assert.rejects(registered["tool:execute.before"]!({ tool: "shell", input: { command: "rm -rf /" } }), /BLOQUEADO/);
  await dispose();

  // OpenCode 1.x
  const hooks = await mod.ArnesGuardian({});
  await assert.rejects(
    hooks["tool.execute.before"]({ tool: "bash" }, { args: { command: "git push --force" } }),
    /BLOQUEADO/,
  );
  await hooks["tool.execute.before"]({ tool: "bash" }, { args: { command: "git status" } });
});
