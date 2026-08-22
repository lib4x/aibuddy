/**
 * SkillStorage — file-IO abstraction for the skill subsystem.
 *
 * Two implementations live outside this package:
 *   - apps/server: R2-backed (`createR2SkillStorage`)
 *   - apps/desktop: FS-backed (`createFsSkillStorage`)  — future
 *
 * The abstraction holds three invariants:
 *   1. Authoritative — anything `writeSkill` returns successful is durably stored.
 *      Caches (see SkillMetaCache) are advisory; storage is the source of truth.
 *   2. Atomic per skill — `writeSkill(scope, name, files)` should leave the store
 *      in a state where `listSkills` either sees the complete new skill or the
 *      previous version. Implementations achieve this via per-file PUT order
 *      (write SKILL.md last) or backend-native atomicity.
 *   3. Path-safe — every implementation MUST reject relPath containing `..`,
 *      absolute paths, or backslashes that would escape the skill root. Callers
 *      pass user-derived strings; sanitization is the storage's responsibility.
 *
 * Store vs sandbox:
 *   This storage is the authoritative *definition* of a skill. At runtime an
 *   activated skill is materialized OUT of here into the task sandbox's
 *   `.skills/` mount (see `agent/skill/sandbox-mount.ts`); the agent then reads
 *   and executes against that copy. Storage is never read directly by tools
 *   during a turn — only by the registry (discovery / metadata) and the copier.
 */

import type { SkillScope, SkillTreeNode } from "@aibuddy/common";

/**
 * One file inside a skill package. `relPath` is normalized forward-slash; the
 * storage MUST NOT allow `..`, leading `/`, or `\` segments.
 */
export interface SkillFile {
  relPath: string;
  content: string;
}

/**
 * Raw `SKILL.md` content paired with the skill's directory name. Returned by
 * `listSkills` so the registry can run `parseSkillFromRaw` in one pass without
 * a second round-trip to read each frontmatter.
 *
 * Implementations may use a side index (e.g. `.meta.json`) to populate this
 * without N GETs — the contract is on the shape, not the implementation.
 */
export interface SkillRawEntry {
  name: string;
  rawSkillMd: string;
}

export interface SkillStorage {
  /**
   * List every skill in a scope, returning each skill's raw SKILL.md content.
   * Returns an empty array when the scope has no skills (not an error).
   */
  listSkills(scope: SkillScope): Promise<SkillRawEntry[]>;

  /**
   * Read a single file inside a skill. Returns `null` for "not found";
   * throws only on real IO errors (permissions, network down).
   *
   * `relPath = "SKILL.md"` returns the raw (frontmatter + body) content;
   * stripping frontmatter is the registry's concern, not storage's.
   */
  readFile(scope: SkillScope, name: string, relPath: string): Promise<string | null>;

  /**
   * Walk a skill directory and return its tree for UI display. Returns an
   * empty array when the skill does not exist (not an error).
   */
  readTree(scope: SkillScope, name: string): Promise<SkillTreeNode[]>;

  /**
   * Write a complete skill, replacing any prior version of the same name.
   * `files` MUST contain a `SKILL.md` entry; the storage is allowed to assume
   * the registry has already parsed and validated it.
   *
   * Implementations should be best-effort atomic per invariant #2.
   */
  writeSkill(scope: SkillScope, name: string, files: SkillFile[]): Promise<void>;

  /** Remove every file under a skill. Idempotent — no error if absent. */
  deleteSkill(scope: SkillScope, name: string): Promise<void>;

  /** Lightweight existence check without reading content. */
  skillExists(scope: SkillScope, name: string): Promise<boolean>;
}
