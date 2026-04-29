/**
 * Skill module — types and constants.
 *
 * Hard invariants enforced across this module (kept in one place for review):
 *
 * 1. L1-only baseline — full SKILL.md body NEVER lives in the system prompt;
 *    only metadata (name + description) is injected every round.
 * 2. Namespace isolation — file paths are always relative to `<skillsDir>/<name>/`;
 *    `..`, absolute paths and symlinks must be rejected by the registry.
 * 3. Failure ≠ throw — `view_skill` execute returns `{ error }` tool result on
 *    every failure path; throwing would break the agent round and leave a stale
 *    tool call in the transcript that compaction can't reduce.
 * 4. Trust at registry time — source → trustLevel is fixed when the directory is
 *    scanned; runtime cannot elevate trust.
 * 5. Gating filters L1, never blocks L2 — skills whose `allowed-tools` are not
 *    satisfied by the agent's effective tool keys are hidden from the model
 *    upfront. The model never sees an "unavailable" skill it might try to load.
 * 6. Kill switch is mutually visible — when active, both L1 list and the
 *    `view_skill` tool are absent from the model's view (not "present but
 *    erroring"). This prevents the model from learning to retry.
 * 7. Activation lifecycle is harness-owned — the agent cannot call unload/reload;
 *    LRU bookkeeping is observability-only in this round (proactive downgrade
 *    deferred — existing compaction tier already drops body on context pressure).
 * 8. Audit is append-only — events are emitted via logger and never amended.
 */

import type { SkillSource } from "@zapvol/common";

// ============================================================================
// Trust level — derived from source at scan time, never elevated at runtime
// ============================================================================

export type TrustLevel = "high" | "medium" | "low";

// ============================================================================
// Activation tracker — per-agent-run state for LRU + loop guard (3.5 / 3.8 B)
// ============================================================================

export interface ActivationRecord {
  skillName: string;
  firstUsedAt: number;
  lastUsedAt: number;
  /** Times this skill has been loaded (any path) within the tracker's lifetime. */
  count: number;
}

export interface CreateSkillActivationTrackerOptions {
  /**
   * Soft cap on simultaneously "active" L2 skills. Beyond this, `selectStaleByLru()`
   * returns the oldest names — current implementation only audits the overflow;
   * proactive downgrade is left to the regular compaction tier.
   * Default: 3.
   */
  maxConcurrent?: number;
  /**
   * Hard cap on times the same skill may be loaded within one tracker. When
   * exceeded, `checkLoopGuard()` returns `aborted: true` and the orchestrator
   * surfaces a `skill_loop_aborted` error result instead of executing.
   * Default: 20.
   */
  maxRoundsPerSkill?: number;
}

export interface SkillActivationTracker {
  /** Bumps LRU + increments count; returns the post-update record. */
  record(skillName: string): ActivationRecord;
  getRecord(skillName: string): ActivationRecord | undefined;
  list(): ActivationRecord[];
  /** LRU order, least-recently-used first. */
  lruList(): string[];
  /** True when the recorded count for this skill is past the loop-guard threshold. */
  checkLoopGuard(skillName: string): { aborted: boolean; count: number };
  /** Names beyond the maxConcurrent watermark, ordered LRU-first. */
  selectStaleByLru(): string[];
}

// ============================================================================
// Audit events — minimal Stage-0 shape (3.9 D)
// ============================================================================

export type SkillAuditEventType =
  | "skill_loaded"
  | "skill_load_failed"
  | "skill_loop_aborted"
  | "skill_kill_switched"
  | "skill_gate_filtered";

export type SkillTriggerSource = "model_auto" | "user_explicit";

export interface SkillAuditEvent {
  type: SkillAuditEventType;
  taskId: string;
  userId: string;
  timestamp: number;
  skillName?: string;
  path?: string;
  source?: SkillSource;
  trustLevel?: TrustLevel;
  triggeredBy?: SkillTriggerSource;
  /** Filled on failures and gate filters. */
  reason?: string;
  /** Activation count snapshot — set on skill_loaded / skill_loop_aborted. */
  count?: number;
}

// ============================================================================
// Error codes for LoadSkill tool result (3.8 B)
// ============================================================================

export type SkillLoadErrorCode =
  | "skill_not_found"
  | "skill_file_not_found"
  | "skill_load_failed"
  | "skill_loop_aborted"
  | "skill_kill_switched"
  | "skill_path_invalid";
