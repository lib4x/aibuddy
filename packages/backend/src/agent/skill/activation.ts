/**
 * Per-agent-run state tracking skill activations. Two jobs:
 *   - LRU order for `maxConcurrent` overflow observability (Map insertion
 *     order is the LRU; `record()` re-inserts to maintain it).
 *   - Hard cap on per-skill activations within one tracker, surfaced as
 *     `skill_loop_aborted` to break ReAct loops.
 *
 * Tracker lives one agent round; a new round resets counts.
 */

import type {
  ActivationRecord,
  CreateSkillActivationsOptions,
  SkillActivations,
} from "./types";

const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_MAX_ROUNDS_PER_SKILL = 20;

export function createSkillActivations(
  opts: CreateSkillActivationsOptions = {},
): SkillActivations {
  const maxConcurrent = opts.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  const maxRoundsPerSkill = opts.maxRoundsPerSkill ?? DEFAULT_MAX_ROUNDS_PER_SKILL;

  // Map insertion order = LRU order (oldest first). `record()` deletes-and-sets
  // to move the entry to the end on every touch.
  const records = new Map<string, ActivationRecord>();

  return {
    record(skillName) {
      const now = Date.now();
      const existing = records.get(skillName);
      const next: ActivationRecord = existing
        ? { ...existing, lastUsedAt: now, count: existing.count + 1 }
        : { skillName, firstUsedAt: now, lastUsedAt: now, count: 1 };
      records.delete(skillName);
      records.set(skillName, next);
      return next;
    },

    getRecord(skillName) {
      return records.get(skillName);
    },

    list() {
      return [...records.values()];
    },

    lruList() {
      return [...records.keys()];
    },

    checkLoopGuard(skillName) {
      // Caller invokes before record(), so `count` is the prior value. Trip
      // when prior >= max so the (max+1)-th attempt aborts.
      const count = records.get(skillName)?.count ?? 0;
      return { aborted: count >= maxRoundsPerSkill, count };
    },

    selectStaleByLru() {
      if (records.size <= maxConcurrent) return [];
      return [...records.keys()].slice(0, records.size - maxConcurrent);
    },
  };
}
