/**
 * Skill activation tracker — per-agent-run state.
 *
 * Two jobs:
 *   - 3.5 — Maintain LRU order over loaded skills so we can flag overflow
 *           beyond `maxConcurrent` (observability today; proactive downgrade
 *           deferred — the existing compaction tier already drops body on
 *           context pressure).
 *   - 3.8 B — Hard cap on times the same skill is loaded within one tracker.
 *             When exceeded, orchestrator surfaces `skill_loop_aborted` instead
 *             of executing — the doc's "agent stuck in a ReAct loop" signal.
 *
 * Lifetime: one tracker per `createTools()` call. That's per agent run, which
 * is per round in the standard runAgentRound path. A new round = fresh tracker
 * = reset counts. Tasks spanning many rounds get one tracker per round, which
 * matches the doc's "max 20 same-skill activations per ReAct loop" intent.
 */

import type {
  ActivationRecord,
  CreateSkillActivationTrackerOptions,
  SkillActivationTracker,
} from "./types";

const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_MAX_ROUNDS_PER_SKILL = 20;

export function createSkillActivationTracker(
  opts: CreateSkillActivationTrackerOptions = {},
): SkillActivationTracker {
  const maxConcurrent = opts.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  const maxRoundsPerSkill = opts.maxRoundsPerSkill ?? DEFAULT_MAX_ROUNDS_PER_SKILL;

  const records = new Map<string, ActivationRecord>();
  /** LRU order — index 0 is least-recently-used, last index is most-recent. */
  const lru: string[] = [];

  function bumpLru(name: string) {
    const i = lru.indexOf(name);
    if (i !== -1) lru.splice(i, 1);
    lru.push(name);
  }

  return {
    record(skillName) {
      const now = Date.now();
      const existing = records.get(skillName);
      const next: ActivationRecord = existing
        ? { ...existing, lastUsedAt: now, count: existing.count + 1 }
        : { skillName, firstUsedAt: now, lastUsedAt: now, count: 1 };
      records.set(skillName, next);
      bumpLru(skillName);
      return next;
    },

    getRecord(skillName) {
      return records.get(skillName);
    },

    list() {
      return [...records.values()];
    },

    lruList() {
      return [...lru];
    },

    checkLoopGuard(skillName) {
      const r = records.get(skillName);
      const count = r?.count ?? 0;
      // Trigger when about-to-exceed: the orchestrator calls this BEFORE record(),
      // so `count` is the prior value. We trip when prior >= max — that means
      // this would-be load is the (max+1)-th attempt.
      return { aborted: count >= maxRoundsPerSkill, count };
    },

    selectStaleByLru() {
      if (lru.length <= maxConcurrent) return [];
      return lru.slice(0, lru.length - maxConcurrent);
    },
  };
}
