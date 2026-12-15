// Cursor (Grok Build — Agents Window): AGENTS.md, .cursor/rules/*.mdc,
// .agents/skills, .cursor/agents, .cursor/mcp.json y .cursor/hooks.json.
// Docs: https://docs.grok.com/build/agents-window/rules · /subagents · /hooks
import type { HookEvent, ResolvedHarness } from "../core/schema.ts";
import type { Adapter, GeneratedFile } from "../core/types.ts";
import {
  agentsMd,
  envStyle,
  filterTarget,
  frontmatter,
  isReadOnly,
  json,
  mapValues,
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

const EVENTS: Record<HookEvent, string> = {
  "session-start": "sessionStart",
  "prompt-submit": "beforeSubmitPrompt",
  "pre-tool": "preToolUse",
  "post-tool": "postToolUse",
  stop: "stop",
  "session-end": "sessionEnd",
};

/** Combinaciones con evento específico en Cursor (sin necesidad de matcher). */
function specificEvent(event: HookEvent, matcher?: string): string | undefined {
  if (event === "post-tool" && (matcher === "edit" || matcher === "write")) return "afterFileEdit";
  if (event === "pre-tool" && matcher === "bash") return "beforeShellExecution";
  if (event === "pre-tool" && matcher === "mcp") return "beforeMCPExecution";
  if (event === "pre-tool" && matcher === "read") return "beforeReadFile";
  return undefined;
}

export const cursor: Adapter = {
  id: "cursor",
  name: "Cursor / Grok Build",
  binaries: ["cursor-agent", "grok", "cursor"],
  generate(h: ResolvedHarness) {
    const n = new Notes("cursor");
    const files: GeneratedFile[] = [{ path: "AGENTS.md", content: agentsMd(h) }];

    for (const r of filterTarget(h.rules, "cursor")) {
      if (r.root || !r.globs?.length) continue;
      files.push({
        path: `.cursor/rules/${r.id}.mdc`,
        content: frontmatter({ description: r.description, globs: r.globs.join(","), alwaysApply: false }, r.body),
      });
    }
    noteRules(h, n, "cursor", true);

    files.push(...sharedAgentsSkills(h));
    noteSkills(h, n, "cursor", true);
    noteCommandsAsSkills(h, n, "cursor");

    for (const a of filterTarget(h.agents, "cursor")) {
      files.push({
        path: `.cursor/agents/${a.id}.md`,
        content: frontmatter(
          {
            name: a.id,
            description: a.description,
            model: resolveModel(h, a.model, "cursor", n, a.id) ?? "inherit",
            readonly: isReadOnly(a.tools) || undefined,
          },
          a.body,
        ),
      });
      n.add(
        "agents",
        a.id,
        a.tools && !isReadOnly(a.tools) ? "lossy" : "full",
        a.tools && !isReadOnly(a.tools) ? "Cursor no filtra herramientas; solo `readonly`" : undefined,
      );
    }

    const servers = filterTarget(h.mcp, "cursor");
    if (servers.length) {
      const mcpServers = Object.fromEntries(
        servers.map((s) => [
          s.name,
          s.transport === "http"
            ? { url: s.url, headers: mapValues(s.headers, (v) => envStyle(v, "cursor")) }
            : { command: s.command, args: s.args, env: mapValues(s.env, (v) => envStyle(v, "cursor")) },
        ]),
      );
      files.push({ path: ".cursor/mcp.json", content: json({ mcpServers }) });
    }
    noteMcp(h, n, "cursor");

    const hooksIn = filterTarget(h.hooks, "cursor");
    if (hooksIn.length) {
      const hooks: Record<string, unknown[]> = {};
      for (const hk of hooksIn) {
        const specific = specificEvent(hk.event, hk.matcher);
        const ev = specific ?? EVENTS[hk.event];
        (hooks[ev] ??= []).push({
          command: hookCommand(hk.command, "cursor"),
          ...(hk.matcher && !specific ? { matcher: hk.matcher } : {}),
          ...(hk.timeout ? { timeout: hk.timeout } : {}),
        });
        const lossy = Boolean(hk.matcher && !specific);
        n.add("hooks", hk.id ?? hk.event, lossy ? "lossy" : "full", lossy ? "matcher no verificado en Cursor" : undefined);
      }
      files.push({ path: ".cursor/hooks.json", content: json({ version: 1, hooks }) });
    }

    const { allow, ask, deny } = h.permissions;
    if (allow.length + ask.length + deny.length) {
      skipAll(n, "permissions", [{ id: "policy" }], "Cursor no tiene archivo de permisos por proyecto verificado");
    }
    return { files, notes: n.list };
  },
};
