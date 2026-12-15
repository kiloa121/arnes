// GitHub Copilot (CLI + VS Code "Copilot harness"): AGENTS.md,
// .github/instructions/*.instructions.md, .agents/skills, .github/agents,
// .mcp.json (compartido con Claude) y .github/hooks/arnes.json.
// Docs: https://docs.github.com/en/copilot/reference/custom-instructions-support
//       https://code.visualstudio.com/docs/copilot/customization/hooks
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
  sharedMcpJson,
  skipAll,
} from "./shared.ts";

const EVENTS: Record<HookEvent, string> = {
  "session-start": "sessionStart",
  "prompt-submit": "userPromptSubmitted",
  "pre-tool": "preToolUse",
  "post-tool": "postToolUse",
  stop: "agentStop",
  "session-end": "sessionEnd",
};

export const copilot: Adapter = {
  id: "copilot",
  name: "GitHub Copilot",
  binaries: ["copilot"],
  generate(h: ResolvedHarness) {
    const n = new Notes("copilot");
    const files: GeneratedFile[] = [{ path: "AGENTS.md", content: agentsMd(h) }];

    for (const r of filterTarget(h.rules, "copilot")) {
      if (r.root || !r.globs?.length) continue;
      files.push({
        path: `.github/instructions/${r.id}.instructions.md`,
        content: frontmatter({ description: r.description, applyTo: r.globs.join(",") }, r.body),
      });
    }
    noteRules(h, n, "copilot", true);

    files.push(...sharedAgentsSkills(h));
    noteSkills(h, n, "copilot", true);
    noteCommandsAsSkills(h, n, "copilot");

    for (const a of filterTarget(h.agents, "copilot")) {
      files.push({
        path: `.github/agents/${a.id}.agent.md`,
        content: frontmatter(
          { name: a.id, description: a.description, model: resolveModel(h, a.model, "copilot", n, a.id) },
          a.body,
        ),
      });
      n.add(
        "agents",
        a.id,
        a.tools ? "lossy" : "full",
        a.tools ? "mapeo de herramientas de Copilot pendiente: hereda todas" : undefined,
      );
    }

    const mcp = sharedMcpJson(h);
    if (mcp) files.push(mcp);
    noteMcp(h, n, "copilot");

    const hooksIn = filterTarget(h.hooks, "copilot");
    if (hooksIn.length) {
      const hooks: Record<string, unknown[]> = {};
      for (const hk of hooksIn) {
        (hooks[EVENTS[hk.event]] ??= []).push({
          type: "command",
          bash: hk.command,
          powershell: hk.command,
          ...(hk.timeout ? { timeoutSec: hk.timeout } : {}),
        });
        n.add(
          "hooks",
          hk.id ?? hk.event,
          hk.matcher ? "lossy" : "full",
          hk.matcher ? "Copilot no filtra por herramienta: el hook corre para todas" : undefined,
        );
      }
      files.push({ path: ".github/hooks/arnes.json", content: json({ version: 1, hooks }) });
    }

    const { allow, ask, deny } = h.permissions;
    if (allow.length + ask.length + deny.length) {
      skipAll(n, "permissions", [{ id: "policy" }], "Copilot CLI usa flags (--allow-tool/--deny-tool); lo aplicará `arnes run`");
    }
    return { files, notes: n.list };
  },
};
