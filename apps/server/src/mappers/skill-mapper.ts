/**
 * Skill Mapper
 *
 * Transforms filesystem SkillMetadata + DB state → client Skill type.
 */

import { isTierAccessible, type ModelTier, type Skill, type SkillSource } from "@zapvol/common";

import type { userSkill } from "@/db/schemas";

// ============================================================================
// Internal types
// ============================================================================

type SkillRow = typeof userSkill.$inferSelect;

export interface SkillMetaInput {
  name: string;
  description: string;
  descriptionZh?: string;
  compatibility?: string;
  minTier?: ModelTier;
}

// ============================================================================
// Mappers
// ============================================================================

/**
 * SkillMetadata + DB state → Skill (list item)
 */
export function toSkill(meta: SkillMetaInput, source: SkillSource, enabled: boolean, userTier: ModelTier): Skill {
  const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "pro");

  return {
    name: meta.name,
    description: meta.description,
    descriptionZh: meta.descriptionZh,
    source,
    enabled,
    accessible,
    ...(source !== "user" && { minTier: meta.minTier ?? "pro" }),
  };
}

/**
 * DB row → Skill (for DB-only records without filesystem metadata)
 */
export function toSkillFromRow(row: SkillRow): Skill {
  return {
    name: row.name,
    description: "",
    source: row.source as SkillSource,
    enabled: row.enabled,
    accessible: true,
  };
}
