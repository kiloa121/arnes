// Antigravity CLI (sucesor de Gemini CLI desde jun 2026): AGENTS.md,
// .agents/skills, .agents/agents/*.md y .agents/mcp_config.json.
// Docs: https://antigravity.google/docs/customization-discovery/ · /subagents · /hooks
import type { HookEvent, ResolvedHarness } from "../core/schema.ts";
import type { Adapter, GeneratedFile } from "../core/types.ts";
import {
  agentsMd,
  filterTarget,
  frontmatter,
  json,
  noteCommandsAsSkills,
  noteMcp,
  noteRules,
  Notes,
  noteSkills,
  resolveModel,
  sharedAgentsSkills,
  skipAll,
  hookCommand,
} from "./shared.ts";

const EVENTS: Partial<Record<HookEvent, string>> = {
  "session-start": "SessionStart",
  "pre-tool": "PreToolUse",
  "post-tool": "PostToolUse",
  stop: "Stop",
};

export const antigravity: Adapter = {
  id: "antigravity",
  name: "Antigravity CLI",
  binaries: ["agy"],
  generate(h: ResolvedHarness) {
    const n = new Notes("antigravity");
    const files: GeneratedFile[] = [{ path: "AGENTS.md", content: agentsMd(h) }];
    noteRules(h, n, "antigravity", false);

    files.push(...sharedAgentsSkills(h));
    noteSkills(h, n, "antigravity", true);
    noteCommandsAsSkills(h, n, "antigravity");

    for (const a of filterTarget(h.agents, "antigravity")) {
      files.push({
        path: `.agents/agents/${a.id}.md`,
        content: frontmatter(
          {
            name: a.id,
            description: a.description,
            model: resolveModel(h, a.model, "antigravity", n, a.id) ?? "inherit",
          },
          a.body,
        ),
      });
      n.add(
        "agents",
        a.id,
        a.tools ? "lossy" : "full",
        a.tools ? "nombres de herramientas de Antigravity sin verificar: se omiten" : undefined,
      );
    }

    const servers = filterTarget(h.mcp, "antigravity");
    if (servers.length) {
      const mcpServers = Object.fromEntries(
        servers.map((s) => [
          s.name,
          s.transport === "http"
            ? { serverUrl: s.url, headers: s.headers }
            : { command: s.command, args: s.args, env: s.env },
        ]),
      );
      files.push({ path: ".agents/mcp_config.json", content: json({ mcpServers }) });
    }
    noteMcp(h, n, "antigravity");

    // Hooks: .agents/hooks.json. Antigravity solo respeta "exit 0 + JSON {decision}", así que
    // el guardián (que responde en ese formato) funciona; los hooks propios que bloqueen con exit 2 no.
    const hooksIn = filterTarget(h.hooks, "antigravity");
    if (hooksIn.length) {
      const hooks: Record<string, unknown[]> = {};
      for (const hk of hooksIn) {
        const ev = EVENTS[hk.event];
        if (!ev) {
          n.add("hooks", hk.id ?? hk.event, "skipped", `evento ${hk.event} sin equivalente en Antigravity`);
          continue;
        }
        (hooks[ev] ??= []).push({
          ...(hk.matcher ? { matcher: hk.matcher } : {}),
          hooks: [{ type: "command", command: hookCommand(hk.command, "antigravity"), ...(hk.timeout ? { timeout: hk.timeout } : {}) }],
        });
        const guardian = hk.id?.startsWith("arnes-guardian");
        n.add(
          "hooks",
          hk.id ?? hk.event,
          "lossy",
          guardian ? "formato de hooks.json de Antigravity sin verificar en vivo" : "Antigravity ignora exit 2: el hook no puede bloquear",
        );
      }
      files.push({ path: ".agents/hooks.json", content: json({ hooks }) });
    }
    const { allow, ask, deny } = h.permissions;
    if (allow.length + ask.length + deny.length) {
      skipAll(n, "permissions", [{ id: "policy" }], "Antigravity solo define permisos a nivel de usuario");
    }
    return { files, notes: n.list };
  },
};
