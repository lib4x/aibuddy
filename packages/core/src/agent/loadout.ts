/**
 * Scenario → tool loadout.
 *
 * The tool set a run gets is decided by its SCENARIO, not by a universal base with
 * scattered subtractions. Each scenario declares its loadout as `extends` a base
 * (another scenario, or the primitive "core" / "all" sets) plus `add` / `remove`
 * deltas — so a relationship like "chat = task + team" would read literally.
 *
 * Only the entry/spawn scenarios live here for now (task + the scoped background
 * passes). Subagent and team-member loadouts still resolve through their own paths;
 * migrating them onto this table is the intended next step.
 */

import type { ScenarioKind } from "@aibuddy/tool";

import { ALL_TOOL_KEYS, CORE_TOOL_KEYS } from "./tools";

/**
 * Product-scenario-only tools — belong to a specific surface (career / BD) and must
 * NOT leak into the general assistant loadout. They appear only in their own scenarios.
 */
const SCENARIO_ONLY_TOOLS: readonly string[] = ["matching", "workbench"];

interface LoadoutSpec {
  /** Base to build on: another scenario, the CORE flow-control set, or the full built-in set. */
  extends: ScenarioKind | "core" | "all";
  add?: readonly string[];
  remove?: readonly string[];
}

const LOADOUTS: Record<ScenarioKind, LoadoutSpec> = {
  // General assistant — the broad built-in set, minus the scenario-only product tools.
  task: { extends: "all", remove: SCENARIO_ONLY_TOOLS },
  // Career match analysis — read candidate, read job, save verdict. Nothing else.
  match: { extends: "core", add: ["matching"] },
  // Public company enrichment — open-web research + workbench writes.
  enrich: { extends: "core", add: ["workbench", "execute", "tavily_search", "exa_company_search"] },
  // Targeted deep enrichment — reads the company's own careers site via shell/curl.
  deep_enrich: { extends: "core", add: ["workbench", "execute"] },
};

function baseKeys(base: ScenarioKind | "core" | "all"): readonly string[] {
  if (base === "core") return CORE_TOOL_KEYS;
  if (base === "all") return ALL_TOOL_KEYS;
  return resolveLoadout(base);
}

/** Resolve a scenario's tool-key loadout: walk `extends`, apply add/remove, dedup. */
export function resolveLoadout(kind: ScenarioKind): string[] {
  const spec = LOADOUTS[kind];
  const set = new Set(baseKeys(spec.extends));
  for (const k of spec.add ?? []) set.add(k);
  for (const k of spec.remove ?? []) set.delete(k);
  return [...set];
}
