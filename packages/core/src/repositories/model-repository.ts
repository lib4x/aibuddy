import type { Model, ModelTier, ReasoningEffort } from "@aibuddy/common";

export interface TierConfigData {
  tier: ModelTier;
  defaultModelSlug: string | null;
  defaultModelGatewayId: string | null;
  defaultModelContextWindow: number | null;
  compactionModelSlug: string | null;
  compactionModelGatewayId: string | null;
  /** Context window of the tier's compaction model (from the catalog FK) — null if unset. */
  compactionModelContextWindow: number | null;
  // Execution config
  maxSteps: number;
  allowedTools: string[];
  creditRate: number;
  overageStrategy: string;
  overageLimit: number;
  monthlyCredits: number;
}

export interface UserModelData {
  slug: string;
  provider: string;
  contextWindow: number;
  reasoningEffort: ReasoningEffort;
}

export interface ModelRepository {
  list(): Promise<Model[]>;
  getSysModelBySlug(slug: string): Promise<Model | null>;
  getById(id: string): Promise<Model | null>;
  getTierConfig(tier: ModelTier): Promise<TierConfigData | null>;
  getDefaultTier(): Promise<ModelTier>;
  /** Find a user's BYOK model by provider + slug */
  getUserModelBySlug(userId: string, slug: string, provider?: string): Promise<UserModelData | null>;
}
