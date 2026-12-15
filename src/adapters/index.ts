import type { TargetId } from "../core/schema.ts";
import type { Adapter } from "../core/types.ts";
import { antigravity } from "./antigravity.ts";
import { claude } from "./claude.ts";
import { codex } from "./codex.ts";
import { copilot } from "./copilot.ts";
import { cursor } from "./cursor.ts";
import { opencode } from "./opencode.ts";

export const ADAPTERS: Record<TargetId, Adapter> = { claude, codex, opencode, cursor, antigravity, copilot };
