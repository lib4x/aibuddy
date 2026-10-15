/**
 * Skill 类型定义
 */

import type { UserTier } from "./ai";

export type SkillSource = "system" | "user" | "marketplace";

/**
 * Coarse skill category — the gallery's tab bar, cover theming, and
 * frontmatter validation all key off this fixed set. A skill may declare
 * several; the first is treated as primary (drives the cover hue).
 */
export type SkillCategory = "programming" | "data" | "automation" | "business" | "design" | "media" | "content";

/** Canonical, ordered category list — order IS the tab display order. */
export const SKILL_CATEGORIES: readonly SkillCategory[] = [
  "programming",
  "data",
  "automation",
  "business",
  "design",
  "media",
  "content",
];

/** User-facing copy. Agent discovery continues to use name + description. */
export interface SkillPresentation {
  displayName?: string;
  displayNameZh?: string;
  summary?: string;
  summaryZh?: string;
  publisher?: string;
  /** Content revision time; absent for legacy packages with no recorded date. */
  updatedAt?: string;
}

export interface Skill extends SkillPresentation {
  name: string;
  description: string;
  descriptionZh?: string;
  source: SkillSource;
  enabled: boolean;
  accessible: boolean;
  minTier?: UserTier;
  /**
   * Categories declared in frontmatter (`category:`), filtered to the known
   * {@link SKILL_CATEGORIES} set. Drives gallery filtering + cover theming;
   * the first entry is primary. Absent for skills that declare none.
   */
  category?: SkillCategory[];
  /**
   * Optional cover image URL. When absent the client renders a procedural
   * typographic cover themed by the primary category — so this is pure
   * progressive enhancement, never required.
   */
  coverImage?: string;
  /**
   * Lifetime invocation count, when a usage source is available. Absent ⇒ the
   * gallery card omits the usage line (we never fabricate a zero).
   */
  usageCount?: number;
}

export interface SkillDetail extends SkillPresentation {
  name: string;
  description: string;
  descriptionZh?: string;
  source: SkillSource;
  enabled: boolean;
  accessible: boolean;
  minTier?: UserTier;
  category?: SkillCategory[];
  coverImage?: string;
  usageCount?: number;
  /**
   * Author-declared example prompts (`example_prompts:` in frontmatter) — shown
   * as one-click task starters in the detail dialog. Capped at parse time.
   */
  examplePrompts?: string[];
  examplePromptsZh?: string[];
  content: string;
  tree: SkillTreeNode[];
  metadata?: Record<string, string>;
  compatibility?: string;
  /**
   * Version tag — the auto-assigned `.version` sidecar (monotonic upload
   * revision), falling back to the author-declared frontmatter `version`. Absent
   * for skills that carry neither (legacy vendored uploads with no sidecar).
   */
  version?: string;
}

export interface SkillTreeNode {
  name: string;
  type: "file" | "directory";
  path: string;
  children?: SkillTreeNode[];
}

/**
 * Shape returned by `GET /api/skills` — system + user split surfaces the
 * source distinction directly to the UI so the toolkit page can group
 * without re-scanning the flat list.
 */
export interface SkillListData {
  system: Skill[];
  user: Skill[];
}

/**
 * Admin-only view of a system skill — extends `Skill` with provenance from
 * the DB mirror (`system_skill_setting`). The admin list renders these to
 * show "who uploaded" + "when" alongside the publish toggle.
 *
 * `uploadedBy` / `uploaderName` may be null for skills that predate the
 * provenance columns (legacy vendored uploads) or were synced from R2 by
 * reconcile (no human uploader).
 */
export interface AdminSystemSkill extends Skill {
  uploadedBy: string | null;
  uploaderName: string | null;
  uploadedAt: string;
  /** Version tag from storage metas (`.version` sidecar / frontmatter), when present. */
  version?: string;
  /**
   * True when this DB mirror row has no backing skill in storage (R2/FS) — an
   * orphan left behind by drift (e.g. a skill removed from R2, or a row created
   * by a prior FS-backed run). Surfaced so admin can detect + clean up
   * DB↔storage inconsistency instead of the skill 404-ing on open.
   */
  storageMissing: boolean;
}

/**
 * DB mirror ↔ storage drift, computed by the admin sync check. Names only —
 * the UI groups them by direction of resolution.
 */
export interface SkillSyncStatus {
  /** In the DB mirror but absent from storage → an orphan; should be removed. */
  orphans: string[];
  /** In storage but with no DB mirror row → should be imported. */
  unmirrored: string[];
  /** In both, but the mirror's description / tier is stale → should be updated. */
  mismatched: string[];
  /** Count of skills present + consistent on both sides (nothing to do). */
  synced: number;
}

/** Outcome counts from a one-click align (reconcile DB mirror ← storage). */
export interface SkillSyncResult {
  imported: number;
  removed: number;
  updated: number;
}

// ============================================================================
// SkillScope — logical ownership domain for a skill
// ============================================================================

/**
 * SkillScope — addresses a skill's owning domain independent of physical storage.
 *
 * - `system` is the shared, read-only library (vendored from monorepo `/skills/`).
 * - `user` is per-user private space. On desktop, `userId` is a fixed local sentinel.
 *
 * Storage implementations translate scope to backend-specific keys:
 *   R2:  skills/system/{name}/...       skills/users/{userId}/{name}/...
 *   FS:  {systemDir}/{name}/...         {userDir}/{name}/...
 */
export type SkillScope = { kind: "system" } | { kind: "user"; userId: string };

/** Map a SkillScope to its SkillSource for trust / display. */
export function sourceOfScope(scope: SkillScope): SkillSource {
  return scope.kind === "system" ? "system" : "user";
}

// ============================================================================
// SkillFile / SkillUploadInput — upload payloads
// ============================================================================

/**
 * One file inside a skill package — relative path within the skill directory.
 * Storage implementations are free to write atomically or per-file.
 */
export interface SkillFile {
  /** Relative path within the skill directory, e.g. "SKILL.md" or "references/usage.md". */
  relPath: string;
  /** UTF-8 text content. Binary skills are not supported in v1. */
  content: string;
}

/**
 * Upload-time payload for one skill.
 * `name` is authoritative — must match SKILL.md frontmatter `name`.
 */
export interface SkillUploadInput {
  name: string;
  files: SkillFile[];
}
