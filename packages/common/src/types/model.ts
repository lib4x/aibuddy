/**
 * 模型类型定义
 */

import type { ModelTier } from "./ai";
import type { OverageStrategy } from "./credit";

export type ModelSource = "platform" | "byok";

export interface Model {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  provider: string;
  providers: string[];
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  threshold: number;
  minTier: ModelTier;
  capabilities: Record<string, boolean>;
  enabled: boolean;
  source: ModelSource;
}

export interface TierConfig {
  tier: ModelTier;
  displayName: string;
  description: string | null;
  defaultModelId: string;
  compactionModelId: string;
  allowedTools: string[];
  maxSteps: number;
  monthlyCredits: number;
  creditRate: number;
  overageStrategy: OverageStrategy;
  overageLimit: number;
  isDefault: boolean;
}
