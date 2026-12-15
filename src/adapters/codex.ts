// OpenAI Codex: AGENTS.md, .agents/skills, .codex/agents/*.toml,
// .codex/config.toml (MCP) y .codex/hooks.json.
// Ojo: Codex solo lee .codex/ de proyectos marcados como "de confianza".
// Docs: https://learn.chatgpt.com/docs/config-file/config-reference · /subagents · /hooks
import { stringify as toml } from "smol-toml";
import type { HookEvent, ResolvedHarness } from "../core/schema.ts";
import type { Adapter, GeneratedFile } from "../core/types.ts";
import {
  agentsMd,
  filterTarget,
  json,
  noteCommandsAsSkills,
  noteMcp,
  noteRules,
  Notes,
  noteSkills,
  resolveModel,
  sharedAgentsSkills,
  hookCommand,
} from "./shared.ts";

const EVENTS: Record<HookEvent, string> = {
  "session-start": "SessionStart",
  "prompt-submit": "UserPromptSubmit",
  "pre-tool": "PreToolUse",
  "post-tool": "PostToolUse",
  stop: "Stop",
  "session-end": "SessionEnd",
};

const TRUST = "Codex solo lee .codex/ si el proyecto es de confianza";

export const codex: Adapter = {
  id: "codex",
  name: "OpenAI Codex",
  binaries: ["codex"],
  generate(h: ResolvedHarness) {
    const n = new Notes("codex");
    const files: GeneratedFile[] = [{ path: "AGENTS.md", content: agentsMd(h) }];
    noteRules(h, n, "codex", false);

    files.push(...sharedAgentsSkills(h));
    noteSkills(h, n, "codex", true);
    noteCommandsAsSkills(h, n, "codex");

    for (const a of filterTarget(h.agents, "codex")) {
      const model = resolveModel(h, a.model, "codex", n, a.id);
      files.push({
        path: `.codex/agents/${a.id}.toml`,
        content:
          `# Generado por arnes desde .arnes/ — no editar a mano.\n` +
          toml({
            name: a.id,
            description: a.description,
            ...(model ? { model } : {}),
            developer_instructions: a.body,
          }) +
          "\n",
      });
      n.add(
        "agents",
        a.id,
        a.tools ? "lossy" : "full",
        a.tools ? "Codex no restringe herramientas por subagente (hereda sandbox del padre)" : undefined,
      );
    }

    const servers = filterTarget(h.mcp, "codex");
    if (servers.length) {
      const mcp_servers: Record<string, Record<string, unknown>> = {};
      for (const s of servers) {
        if (s.transport === "http") {
          const http_headers: Record<string, string> = {};
          const env_http_headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(s.headers ?? {})) {
            const m = /^(?:Bearer )?\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(v);
            if (m && k.toLowerCase() === "authorization" && v.startsWith("Bearer ")) {
              mcp_servers[s.name] = { ...mcp_servers[s.name], bearer_token_env_var: m[1] };
            } else if (m) env_http_headers[k] = m[1]!;
            else http_headers[k] = v;
          }
          mcp_servers[s.name] = {
            ...mcp_servers[s.name],
            url: s.url!,
            ...(Object.keys(http_headers).length ? { http_headers } : {}),
            ...(Object.keys(env_http_headers).length ? { env_http_headers } : {}),
          };
        } else {
          const env: Record<string, string> = {};
          const env_vars: string[] = [];
          for (const [k, v] of Object.entries(s.env ?? {})) {
            if (v === `\${${k}}`) env_vars.push(k);
            else env[k] = v;
          }
          mcp_servers[s.name] = {
            command: s.command!,
            ...(s.args?.length ? { args: s.args } : {}),
            ...(Object.keys(env).length ? { env } : {}),
            ...(env_vars.length ? { env_vars } : {}),
          };
        }
      }
      files.push({
        path: ".codex/config.toml",
        content: `# Generado por arnes desde .arnes/ — no editar a mano.\n${toml({ mcp_servers })}\n`,
      });
    }
    noteMcp(h, n, "codex", servers.length ? TRUST : undefined);

    const hooksIn = filterTarget(h.hooks, "codex");
    if (hooksIn.length) {
      const hooks: Record<string, unknown[]> = {};
      for (const hk of hooksIn) {
        // Codex usa el mismo contrato que Claude (stdin JSON, exit 2 bloquea).
        const matcher = hk.matcher === "bash" ? "Bash" : hk.matcher === "mcp" ? "mcp__.*" : hk.matcher;
        (hooks[EVENTS[hk.event]] ??= []).push({
          ...(matcher ? { matcher } : {}),
          hooks: [{ type: "command", command: hookCommand(hk.command, "codex"), ...(hk.timeout ? { timeout: hk.timeout } : {}) }],
        });
        const exact = !hk.matcher || hk.matcher === "bash";
        n.add(
          "hooks",
          hk.id ?? hk.event,
          "lossy",
          exact ? `${TRUST} y aprobar los hooks con /hooks` : "matcher sin traducción verificada a herramientas de Codex",
        );
      }
      files.push({ path: ".codex/hooks.json", content: json({ hooks }) });
    }

    const { allow, ask, deny } = h.permissions;
    if (allow.length + ask.length + deny.length) {
      n.add(
        "permissions",
        "policy",
        "skipped",
        "Codex usa sandbox_mode/approval_policy, no reglas por comando. Usa overrides en .codex/config.toml",
      );
    }
    return { files, notes: n.list };
  },
};
