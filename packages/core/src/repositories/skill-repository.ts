import type { UserTier, SkillSource } from "@aibuddy/common";

/**
 * SkillRepository — DB persistence for the skill subsystem.
 *
 * Two surfaces:
 *   1. Per-user enable map (`user_skill_setting`) — "user X has skill Y of
 *      source S toggled on/off". Per-user preference, no entity meaning.
 *   2. System skill mirror (`system_skill_setting`) — one row per skill in
 *      the system R2 prefix, holding the publish flag + cached metadata +
 *      provenance. Admin list reads this; detail still goes to R2.
 *
 * File IO lives in `SkillStorage`. R2 stays source of truth for content;
 * the system mirror is reconciled from R2 by the admin service (on boot
 * + on demand via the "refresh" button).
 *
 * Server implementation: PG via Drizzle (`apps/server/src/repositories/skill-repository.ts`).
 * Desktop implementation: SQLite (`apps/desktop/src/main/repositories/skill-repository.ts`).
 */
export interface SkillEnabledRecord {
  name: string;
  source: SkillSource;
  enabled: boolean;
}

/**
 * Mirror row + joined uploader display. Returned by `listSystemSkillRecords`
 * so the admin list can render "uploaded by Alice · 3 days ago" without a
 * second query.
 */
export interface SystemSkillRecord {
  name: string;
  enabled: boolean;
  description: string | null;
  descriptionZh: string | null;
  minTier: UserTier | null;
  uploadedBy: string | null;
  uploaderName: string | null;
  uploadedAt: Date;
  /** Uploaded cover image URL (admin-set), or null → fall back to frontmatter
   *  `cover` / a procedural cover. */
  coverImageUrl: string | null;
}

/** A system skill's uploaded cover reference. `path` is the FileStorage handle
 *  (for future deletion); `url` is what clients render. */
export interface SystemSkillCover {
  url: string;
  path: string;
}

/** Upsert payload — write-side mirror of `SystemSkillRecord` minus the join. */
export interface SystemSkillRecordInput {
  name: string;
  description: string | null;
  descriptionZh: string | null;
  minTier: UserTier | null;
  /** Null when the row comes from boot/reconcile (no human uploader). */
  uploadedBy: string | null;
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

  // ──────────────────────────────────────────────────────────────────────
  // System skill mirror (admin list reads this; R2 stays source of truth)
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Full mirror rows joined with `user.name` for uploader display. Sorted
   * by uploadedAt desc by convention so the most recent uploads bubble up.
   */
  listSystemSkillRecords(): Promise<SystemSkillRecord[]>;

  /**
   * Upsert a row from an upload. Preserves `uploadedAt` + `uploadedBy` on
   * re-upload (the row remembers its first uploader); refreshes the cached
   * metadata columns + bumps `updatedAt`.
   */
  upsertSystemSkillRecord(input: SystemSkillRecordInput): Promise<void>;

  /**
   * Reconcile a snapshot from storage into the mirror. Inserts rows missing
   * from DB; refreshes metadata for existing rows; deletes orphan rows whose
   * name no longer exists in storage. Used at boot + by "refresh cache".
   */
  reconcileSystemSkills(snapshot: SystemSkillRecordInput[]): Promise<void>;

  /** Delete one mirror row (paired with `SkillStorage.deleteSkill`). */
  deleteSystemSkillRecord(name: string): Promise<void>;

  /**
   * Set (or, with `null`, clear) the uploaded cover for a system skill. Cover
   * bytes live in FileStorage; this persists the URL + storage path on the
   * mirror row so both the admin and end-user galleries can render it.
   */
  setSystemSkillCover(name: string, cover: SystemSkillCover | null): Promise<void>;

  /**
   * Name → cover URL for every system skill that has an uploaded cover. Lets
   * the end-user skill list overlay uploaded covers without a per-skill lookup.
   */
  listSystemSkillCovers(): Promise<Array<{ name: string; coverImageUrl: string }>>;
}
