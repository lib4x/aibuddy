/**
 * Built-in subagent registry.
 *
 * Built-in subagents are code-defined (not DB-backed) capabilities a capability
 * package contributes at boot via `registerBuiltInSubagent` — mirroring how tools
 * register in `init-tools`. Core stays generic: it names no specific capability.
 * They coexist with user-customisable subagents from the `agents` table:
 *
 *   subagentDefs = [...builtIn(tier), ...fromDb(tier)]
 *
 * Precedence: built-in wins on slug collision (DB records shadowing a built-in type
 * are skipped with a warning). The engine (`buildSubagentDefs`) resolves each
 * registration's blueprint per run and adds the run-neutral half (tier model /
 * compaction + the canonical stop stack).
 *
 * A built-in subagent is the right shape for tools whose useful unit is a *ReAct
 * loop*, not a single action (e.g. the knowledge subagent's search → read → answer
 * chain). Wrapping them keeps the main context clean and runs the inner loop in an
 * isolated RuntimeContext instead of the main conversation.
 */

import type { BuiltInSubagentRegistration } from "@aibuddy/tool";

/**
 * Master rollback for the whole built-in-subagent mechanism: set
 * ENABLE_BUILTIN_SUBAGENTS=false to disable all built-ins and return their
 * tools to the main agent's direct loadout.
 */
export function builtInSubagentsEnabled(): boolean {
  return process.env.ENABLE_BUILTIN_SUBAGENTS !== "false";
}

const registrations: BuiltInSubagentRegistration[] = [];

/**
 * Register a built-in subagent. A capability package calls this once at boot (see
 * `init-tools`), the same way it registers its tool. Idempotent by `type` so a
 * repeated boot (tests) can't double-register.
 */
export function registerBuiltInSubagent(registration: BuiltInSubagentRegistration): void {
  if (registrations.some((r) => r.type === registration.type)) return;
  registrations.push(registration);
}

/** The registrations to resolve for a run — empty when the feature flag is off (rollback path). */
export function builtInSubagentRegistrations(): readonly BuiltInSubagentRegistration[] {
  return builtInSubagentsEnabled() ? registrations : [];
}

/** Built-in subagent type slugs — used to skip DB records that would shadow a built-in. */
export function builtInSubagentTypes(): ReadonlySet<string> {
  return new Set(registrations.map((r) => r.type));
}

/**
 * Tools that ONLY appear in built-in subagent loadouts — stripped from the main
 * agent's direct toolkit. Derived from the registrations' declared `internalOnlyTools`.
 * Empty when the feature flag is off (main agent regains direct access — rollback path).
 */
export function internalOnlyToolsForMainAgent(): ReadonlySet<string> {
  if (!builtInSubagentsEnabled()) return new Set();
  return new Set(registrations.flatMap((r) => r.internalOnlyTools ?? []));
}
