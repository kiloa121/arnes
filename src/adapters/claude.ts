// Claude Code: CLAUDE.md (+ @AGENTS.md), .claude/{rules,skills,commands,agents},
// .mcp.json y .claude/settings.json (hooks + permisos).
// Docs: https://code.claude.com/docs/en/memory · /sub-agents · /hooks · /settings
import { appliesTo, type HookEvent, type ResolvedHarness } from "../core/schema.ts";
import type { Adapter, GeneratedFile } from "../core/types.ts";
import {
  agentsMd,
  filterTarget,
  frontmatter,
  GENERATED_NOTICE,
  json,
  noteMcp,
  Notes,
  parsePermission,
  resolveModel,
  sharedMcpJson,
  skillFiles,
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

const TOOLS: Record<string, string[]> = {
  read: ["Read"],
  edit: ["Edit", "Write", "NotebookEdit"],
  write: ["Write"],
  bash: ["Bash"],
  search: ["Grep", "Glob"],
  web: ["WebFetch", "WebSearch"],
  task: ["Agent"],
  mcp: [],
};

/** "edit|bash" -> "Edit|Write|NotebookEdit|Bash"; nombres desconocidos pasan tal cual. */
export function claudeMatcher(m: string | undefined): string | undefined {
  if (!m) return undefined;
  return m
    .split("|")
    .flatMap((part) => (part === "mcp" ? ["mcp__.*"] : (TOOLS[part] ?? [part])))
    .join("|");
}

export function claudePermission(p: string): string {
  const { tool, arg } = parsePermission(p);
  const wrap = (name: string, a = arg) => (a && a !== "*" ? `${name}(${a})` : name);
  switch (tool) {
    case "bash":
      return wrap("Bash");
    case "read":
    case "search":
      return wrap("Read");
    case "edit":
    case "write":
      return wrap("Edit");
    case "web":
      return arg && arg !== "*" ? `WebFetch(domain:${arg})` : "WebFetch";
    case "mcp":
      return arg ? `mcp__${arg}` : "mcp__*";
    case "task":
      return wrap("Agent");
    default:
      return p;
  }
}

export const claude: Adapter = {
  id: "claude",
  name: "Claude Code",
  binaries: ["claude"],
  generate(h: ResolvedHarness) {
    const n = new Notes("claude");
    const files: GeneratedFile[] = [];

    // Instrucciones: AGENTS.md compartido + CLAUDE.md que lo importa.
    files.push({ path: "AGENTS.md", content: agentsMd(h) });
    const claudeOnly = h.rules.filter((r) => r.root && r.targets?.length === 1 && r.targets[0] === "claude");
    files.push({
      path: "CLAUDE.md",
      content: [`<!-- ${GENERATED_NOTICE} -->`, "@AGENTS.md", ...claudeOnly.map((r) => r.body)].join("\n\n") + "\n",
    });
    for (const r of h.rules) {
      if (!appliesTo(r, "claude")) continue;
      if (!r.root && r.globs?.length) {
        files.push({
          path: `.claude/rules/${r.id}.md`,
          content: frontmatter({ description: r.description, paths: r.globs }, r.body),
        });
      }
      n.add("rules", r.id, "full");
    }

    for (const s of filterTarget(h.skills, "claude")) {
      files.push(...skillFiles(s, ".claude/skills"));
      n.add("skills", s.id, "full");
    }

    for (const c of filterTarget(h.commands, "claude")) {
      files.push({
        path: `.claude/commands/${c.id}.md`,
        content: frontmatter({ description: c.description, "argument-hint": c.argumentHint }, c.body),
      });
      n.add("commands", c.id, "full");
    }

    for (const a of filterTarget(h.agents, "claude")) {
      const tools = a.tools?.flatMap((t) => TOOLS[t] ?? [t]);
      files.push({
        path: `.claude/agents/${a.id}.md`,
        content: frontmatter(
          {
            name: a.id,
            description: a.description,
            tools: tools?.length ? tools.join(", ") : undefined,
            model: resolveModel(h, a.model, "claude", n, a.id),
          },
          a.body,
        ),
      });
      n.add("agents", a.id, "full");
    }

    const mcp = sharedMcpJson(h);
    if (mcp) files.push(mcp);
    noteMcp(h, n, "claude");

    // settings.json: hooks + permisos.
    const settings: Record<string, unknown> = { $schema: "https://json.schemastore.org/claude-code-settings.json" };
    const hooks: Record<string, { matcher?: string; hooks: unknown[] }[]> = {};
    for (const hk of filterTarget(h.hooks, "claude")) {
      const ev = EVENTS[hk.event];
      (hooks[ev] ??= []).push({
        matcher: claudeMatcher(hk.matcher),
        hooks: [{ type: "command", command: hookCommand(hk.command, "claude"), timeout: hk.timeout }],
      });
      n.add("hooks", hk.id ?? `${hk.event}:${hk.command}`, "full");
    }
    if (Object.keys(hooks).length) settings.hooks = hooks;
    const { allow, ask, deny } = h.permissions;
    if (allow.length || ask.length || deny.length) {
      settings.permissions = {
        allow: allow.length ? allow.map(claudePermission) : undefined,
        ask: ask.length ? ask.map(claudePermission) : undefined,
        deny: deny.length ? deny.map(claudePermission) : undefined,
      };
      n.add("permissions", "policy", "full");
    }
    if (Object.keys(settings).length > 1) files.push({ path: ".claude/settings.json", content: json(settings) });

    return { files, notes: n.list };
  },
};
