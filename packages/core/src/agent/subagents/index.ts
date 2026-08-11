/**
 * Built-in subagent registry.
 *
 * Built-in subagents are code-defined (not DB-backed) capabilities that the
 * platform provides to every tier that has the relevant tools enabled. They
 * coexist with user-customisable subagents from the `agents` table:
 *
 *   subagentDefs = [...builtIn(tierCfg), ...fromDb(tierCfg)]
 *
 * Precedence: built-in wins on slug collision. DB records that shadow a
 * built-in type are skipped with a warning.
 *
 * A built-in subagent is the right shape for tools whose useful unit is a
 * *ReAct loop*, not a single action (e.g. BUA's extract → reason → click →
 * extract chain). Exposing such tools to the main agent forces the main
 * context to host the inner loop, which scales quadratically with the main
 * conversation length. Wrapping them in a subagent keeps the main context
 * clean and lets the inner loop run in an isolated RuntimeContext.
 */

import type { ModelRef } from "@aibuddy/common";

import type { SubagentDefinition } from "../types";
import { BROWSER_SUBAGENT_TYPE, createBrowserSubagent } from "./browser-subagent";
import { createKnowledgeSubagent, KNOWLEDGE_SUBAGENT_TYPE } from "./knowledge-subagent";

export { BROWSER_SUBAGENT_TYPE, BROWSER_SUBAGENT_INSTRUCTIONS } from "./browser-subagent";
export { KNOWLEDGE_SUBAGENT_TYPE, KNOWLEDGE_SUBAGENT_INSTRUCTIONS } from "./knowledge-subagent";

/** Inputs needed to resolve every built-in subagent for a tier. */
export interface BuiltInSubagentDeps {
  allowedTools: readonly string[];
  defaultModelId: string;
  /** Context window of `defaultModelId` — agentLoop needs it for compaction thresholds. */
  defaultContextWindow: number;
  /** Tier-level compaction (cheap) model + window — shared across all subagents on this tier. */
  compactionModel: ModelRef;
  maxSteps?: number;
  /** Whether the current task has knowledge documents attached. The knowledge
   *  subagent is offered only when true (in addition to the tier's `knowledge`
   *  gate) — with nothing attached there's nothing to answer from. Default false. */
  hasKnowledge?: boolean;
}

/**
 * Master rollback for the whole built-in-subagent mechanism (browser + knowledge):
 * set ENABLE_BUILTIN_BROWSER_SUBAGENT=false to disable all built-ins and return
 * their tools to the main agent's direct loadout.
 */
export function builtInSubagentsEnabled(): boolean {
  return process.env.ENABLE_BUILTIN_BROWSER_SUBAGENT !== "false";
}

/** Produce every built-in subagent definition applicable to the given tier. */
export function createBuiltInSubagents(deps: BuiltInSubagentDeps): SubagentDefinition[] {
  if (!builtInSubagentsEnabled()) return [];
  return [
    createBrowserSubagent(deps),
    createKnowledgeSubagent(deps),
    // Future built-ins slot in here.
  ].filter((x): x is SubagentDefinition => x !== null);
}

/** Built-in subagent type slugs — used to filter DB records that shadow built-ins. */
export const BUILT_IN_SUBAGENT_TYPES: ReadonlySet<string> = new Set([BROWSER_SUBAGENT_TYPE, KNOWLEDGE_SUBAGENT_TYPE]);

/**
 * Tools that ONLY appear in built-in subagent loadouts — never on the main
 * agent's direct toolkit.
 *
 * Their presence in a tier's `allowedTools` remains the tier gate (see each
 * subagent's factory — it reads `allowedTools`), but the main agent itself
 * receives a filtered loadout that strips these entries.
 *
 * When the feature flag is off, this set is empty — main agent regains direct
 * access to these tools as a rollback path.
 */
const INTERNAL_ONLY_TOOLS_SET: ReadonlySet<string> = new Set(["browser", "knowledge"]);

export function internalOnlyToolsForMainAgent(): ReadonlySet<string> {
  if (!builtInSubagentsEnabled()) return new Set();
  return INTERNAL_ONLY_TOOLS_SET;
}
