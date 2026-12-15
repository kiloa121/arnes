// OpenCode 2.x: AGENTS.md, .agents/skills, .opencode/agents/*.md y
// opencode.json (mcp.servers + permissions). Verificado contra
// https://opencode.ai/config.json (mcp.servers, permissions: [{action,resource,effect}]).
import type { ResolvedHarness } from "../core/schema.ts";
import type { Adapter, GeneratedFile } from "../core/types.ts";
import {
  agentsMd,
  envStyle,
  filterTarget,
  frontmatter,
  json,
  mapValues,
  noteCommandsAsSkills,
  noteMcp,
  noteRules,
  Notes,
  noteSkills,
  parsePermission,
  resolveModel,
  sharedAgentsSkills,
  skipAll,
} from "./shared.ts";

const ACTIONS: Record<string, string> = {
  bash: "shell",
  read: "read",
  search: "read",
  edit: "edit",
  write: "edit",
  web: "webfetch",
  task: "subagent",
};

export function opencodeRule(p: string, effect: "allow" | "ask" | "deny") {
  const { tool, arg } = parsePermission(p);
  if (tool === "mcp") return { action: arg ? `${arg}_*` : "*", resource: "*", effect };
  return { action: ACTIONS[tool] ?? tool, resource: arg ?? "*", effect };
}

export const opencode: Adapter = {
  id: "opencode",
  name: "OpenCode",
  binaries: ["opencode"],
  generate(h: ResolvedHarness) {
    const n = new Notes("opencode");
    const files: GeneratedFile[] = [{ path: "AGENTS.md", content: agentsMd(h) }];
    noteRules(h, n, "opencode", false);

    files.push(...sharedAgentsSkills(h));
    noteSkills(h, n, "opencode", true);
    noteCommandsAsSkills(h, n, "opencode");

    for (const a of filterTarget(h.agents, "opencode")) {
      const readOnly = a.tools && !a.tools.some((t) => ["edit", "write", "bash"].includes(t));
      files.push({
        path: `.opencode/agents/${a.id}.md`,
        content: frontmatter(
          {
            description: a.description,
            mode: "subagent",
            model: resolveModel(h, a.model, "opencode", n, a.id),
            permissions: readOnly
              ? [
                  { action: "edit", resource: "*", effect: "deny" },
                  { action: "shell", resource: "*", effect: "deny" },
                ]
              : undefined,
          },
          a.body,
        ),
      });
      n.add("agents", a.id, "full");
    }

    const config: Record<string, unknown> = { $schema: "https://opencode.ai/config.json" };
    const servers = filterTarget(h.mcp, "opencode");
    if (servers.length) {
      config.mcp = {
        servers: Object.fromEntries(
          servers.map((s) => [
            s.name,
            s.transport === "http"
              ? { type: "remote", url: s.url, headers: mapValues(s.headers, (v) => envStyle(v, "opencode")) }
              : {
                  type: "local",
                  command: [s.command!, ...(s.args ?? [])],
                  environment: mapValues(s.env, (v) => envStyle(v, "opencode")),
                },
          ]),
        ),
      };
    }
    noteMcp(h, n, "opencode");

    // Última regla que coincide gana: allow, luego ask, luego deny.
    const { allow, ask, deny } = h.permissions;
    const rules = [
      ...allow.map((p) => opencodeRule(p, "allow")),
      ...ask.map((p) => opencodeRule(p, "ask")),
      ...deny.map((p) => opencodeRule(p, "deny")),
    ];
    if (rules.length) {
      config.permissions = rules;
      n.add("permissions", "policy", "lossy", "OpenCode no tiene sandbox de SO: los permisos son a nivel de herramienta");
    }
    if (Object.keys(config).length > 1) files.push({ path: "opencode.json", content: json(config) });

    if (h.guardian.enabled) n.add("hooks", "arnes-guardian", "full", "plugin .opencode/plugins/arnes-guardian.js");
    skipAll(
      n,
      "hooks",
      filterTarget(h.hooks, "opencode"),
      "OpenCode no tiene hooks de shell (solo plugins TS); pendiente: generar plugin puente",
    );
    return { files, notes: n.list };
  },
};
