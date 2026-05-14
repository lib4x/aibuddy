import type { SkillSource } from "@zapvol/common";

/**
 * SkillRepository — DB-only persistence for the skill subsystem.
 *
 * After the storage refactor, file IO moved to `SkillStorage` (R2 / FS).
 * The DB now tracks ONLY the enabled-state map — "user X has skill Y of
 * source S toggled on/off" — which is the only piece of skill state that
 * doesn't live with the bytes.
 *
 * Note: enabled rows are always keyed by `userId`, even for system skills,
 * because the toggle is a per-user preference (user X can disable a system
 * skill just for themselves). The `source` column records WHICH skill is
 * being toggled, not the toggle's owner.
 *
 * Server implementation: PG via Drizzle (`apps/server/src/repositories/skill-repository.ts`).
 * Desktop implementation: SQLite (`apps/desktop/src/main/repositories/skill-repository.ts`).
 */
export interface SkillEnabledRecord {
  name: string;
  source: SkillSource;
  enabled: boolean;
}

export interface SkillRepository {
  /**
   * Every enabled-state row for one user, across all sources. The caller
   * (skill-service) keys by `${source}:${name}` to merge with storage-side
   * metadata.
   */
  listEnabled(userId: string): Promise<SkillEnabledRecord[]>;

  /**
   * Upsert one enabled row. Idempotent.
   */
  toggleEnabled(userId: string, name: string, source: SkillSource, enabled: boolean): Promise<void>;

  /**
   * Remove an enabled row entirely — distinct from `toggleEnabled(..., false)`
   * because a truly removed skill has no DB trace, while a disabled one
   * remembers the user's prior preference.
   */
  removeEnabled(userId: string, name: string, source: SkillSource): Promise<void>;

  // ──────────────────────────────────────────────────────────────────────
  // System skill global flag (admin-controlled publish / unpublish)
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Names of system skills the admin has explicitly disabled. The default
   * for any skill not in this set is "enabled". User-facing and agent paths
   * filter by this set; admin paths show all.
   */
  listGloballyDisabledSystemSkills(): Promise<Set<string>>;

  /**
   * Set the global enable flag for one system skill. Idempotent — writing
   * `enabled = true` for a missing row records that default state explicitly
   * (no behavior difference, useful as an audit trail of admin intent).
   */
  setSystemSkillEnabled(name: string, enabled: boolean): Promise<void>;
}
