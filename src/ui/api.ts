// Datos de la interfaz gráfica: solo lee el engine y los informes de la granja.
// Sin HTTP aquí, para poder probarlo directamente.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { estimateTokens } from "../core/budget.ts";
import { sync } from "../core/engine.ts";
import { globalRoot, syncGlobal } from "../core/global.ts";
import type { ResolvedHarness } from "../core/schema.ts";
import type { FidelityNote } from "../core/types.ts";
import type { PlannedChange } from "../core/writer.ts";

export type Scope = "repo" | "global";

export interface Item {
  kind: "rule" | "skill" | "agent";
  id: string;
  description: string;
  layer: string;
  file: string;
  tokens: number;
}

export interface GranjaRun {
  id: string;
  task: string;
  branch: string;
  approved: boolean;
  reason: string;
  attempts: number;
  tokens: number;
  costUsd: number;
}

export interface Overview {
  scope: Scope;
  root: string;
  layers: string[];
  targets: string[];
  items: Item[];
  mcp: string[];
  permissions: ResolvedHarness["permissions"];
  guardian: { enabled: boolean; rules: number };
  pending: { path: string; action: string; reason?: string }[];
  files: number;
  notes: FidelityNote[];
  brain?: ResolvedHarness["brain"];
  granja: GranjaRun[];
}

function plan(scope: Scope, repo: string | undefined, opts: { dryRun: boolean }) {
  if (scope === "global") return syncGlobal(opts);
  if (!repo) throw new Error("no hay repo con .arnes/ en esta carpeta");
  return sync(repo, opts);
}

const visible = (c: PlannedChange) => c.action !== "unchanged";

export function overview(scope: Scope, repo?: string): Overview {
  const out = plan(scope, repo, { dryRun: true });
  const h = out.harness;
  const items: Item[] = [
    ...h.rules.map((r) => ({ kind: "rule" as const, id: r.id, description: r.description ?? "", ...src(r.from), tokens: estimateTokens(r.body) })),
    ...h.skills.map((s) => ({
      kind: "skill" as const,
      id: s.id,
      description: s.description,
      ...src(s.from),
      tokens: estimateTokens(s.description),
    })),
    ...h.agents.map((a) => ({ kind: "agent" as const, id: a.id, description: a.description, ...src(a.from), tokens: estimateTokens(a.body) })),
  ];
  return {
    scope,
    root: scope === "global" ? globalRoot() : h.root,
    layers: h.layers,
    targets: h.targets,
    items,
    mcp: h.mcp.map((m) => m.name),
    permissions: h.permissions,
    guardian: { enabled: h.guardian.enabled, rules: h.guardian.rules.length },
    pending: out.changes.filter(visible).map((c) => ({ path: c.path, action: c.action, reason: c.reason })),
    files: out.files.length,
    notes: out.notes,
    brain: scope === "repo" ? h.brain : undefined,
    granja: scope === "repo" ? granjaRuns(h.root) : [],
  };
}

function src(from: { layer: string; file: string }) {
  return { layer: from.layer, file: from.file };
}

/** Aplica `sync` sin `--force`: lo editado a mano queda intacto y se informa. */
export function apply(scope: Scope, repo?: string) {
  const out = plan(scope, repo, { dryRun: false });
  return {
    written: out.result?.written.length ?? 0,
    deleted: out.result?.deleted.length ?? 0,
    skipped: (out.result?.skipped ?? []).filter((s) => s.action !== "orphan").map((s) => ({ path: s.path, reason: s.reason })),
  };
}

function granjaDir(repo: string): string | undefined {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: repo, encoding: "utf8" }).trim();
    return join(resolve(repo, common), "granja");
  } catch {
    return undefined; // no es un repo git
  }
}

export function granjaRuns(repo: string): GranjaRun[] {
  const dir = granjaDir(repo);
  if (!dir || !existsSync(dir)) return [];
  const runs: GranjaRun[] = [];
  for (const id of readdirSync(dir)) {
    const file = join(dir, id, "run.json");
    if (!existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8"));
    const steps: { tokens?: number; cost_usd?: number | null }[] = r.steps ?? [];
    runs.push({
      id: r.id,
      task: r.task,
      branch: r.branch,
      approved: r.approved,
      reason: r.reason,
      attempts: r.attempts,
      tokens: steps.reduce((t, s) => t + (s.tokens ?? 0), 0),
      costUsd: steps.reduce((t, s) => t + (s.cost_usd ?? 0), 0),
    });
  }
  return runs.sort((a, b) => b.id.localeCompare(a.id));
}

export function granjaReport(repo: string, id: string): string | undefined {
  if (!/^[\w.-]+$/.test(id)) return undefined;
  const dir = granjaDir(repo);
  const file = dir && join(dir, id, "informe.md");
  return file && existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
