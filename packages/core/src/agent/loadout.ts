/**
 * The general-assistant base loadout.
 *
 * A run's tool set is decided by its SCENARIO. Product scenarios (match / job_coach /
 * company_intel / …) compose their own loadouts app-side — the app owns that policy
 * (see the server scenario registry) and puts the result on `Scenario.toolKeys`. The
 * engine knows only the neutral BASE here: every built-in tool minus the scenario-only
 * product tools, used when a run has no scenario (the broad interactive default) or a
 * scenario carries no explicit `toolKeys`. Core therefore enumerates no product scenario.
 */

import { ALL_TOOL_KEYS } from "./tools";

/**
 * Product-scenario-only tools — belong to a specific surface (career / BD) and must NOT
 * leak into the general assistant loadout. They appear only in their own scenarios' toolKeys.
 */
const SCENARIO_ONLY_TOOLS: ReadonlySet<string> = new Set(["matching", "workbench"]);

/** The general assistant's base loadout: every built-in minus the scenario-only product tools. */
export function baseTaskLoadout(): string[] {
  return ALL_TOOL_KEYS.filter((k) => !SCENARIO_ONLY_TOOLS.has(k));
}
