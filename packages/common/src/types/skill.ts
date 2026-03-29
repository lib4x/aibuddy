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
