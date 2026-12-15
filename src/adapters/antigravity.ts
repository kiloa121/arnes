// Antigravity CLI (sucesor de Gemini CLI desde jun 2026): AGENTS.md,
// .agents/skills, .agents/agents/*.md y .agents/mcp_config.json.
// Docs: https://antigravity.google/docs/customization-discovery/ · /subagents · /hooks
import type { ResolvedHarness } from "../core/schema.ts";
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
} from "./shared.ts";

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

    skipAll(
      n,
      "hooks",
      filterTarget(h.hooks, "antigravity"),
      "contrato distinto (solo exit 0 + JSON, falla abierto); pendiente: envoltorio",
    );
    const { allow, ask, deny } = h.permissions;
    if (allow.length + ask.length + deny.length) {
      skipAll(n, "permissions", [{ id: "policy" }], "Antigravity solo define permisos a nivel de usuario");
    }
    return { files, notes: n.list };
  },
};
