/**
 * Skill 类型定义
 */

import type { ModelTier } from "./ai";

export type SkillSource = "system" | "user" | "marketplace";

export interface Skill {
  name: string;
  description: string;
  descriptionZh?: string;
  source: SkillSource;
  enabled: boolean;
  accessible: boolean;
  minTier?: ModelTier;
}

export interface SkillDetail {
  name: string;
  description: string;
  descriptionZh?: string;
  source: SkillSource;
  enabled: boolean;
  accessible: boolean;
  minTier?: ModelTier;
  content: string;
  tree: SkillTreeNode[];
  metadata?: Record<string, string>;
  compatibility?: string;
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
