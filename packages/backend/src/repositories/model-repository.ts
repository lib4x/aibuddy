import type { Model, ModelTier } from "@zapvol/common";

export interface TierConfigData {
  tier: ModelTier;
  defaultModelSlug: string | null;
  defaultModelGatewayId: string | null;
  defaultModelContextWindow: number | null;
  compactionModelSlug: string | null;
  compactionModelGatewayId: string | null;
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
}

export interface ModelRepository {
  list(): Promise<Model[]>;
  getBySlug(slug: string): Promise<Model | null>;
  getById(id: string): Promise<Model | null>;
  getTierConfig(tier: ModelTier): Promise<TierConfigData | null>;
  getDefaultTier(): Promise<ModelTier>;
  /** Check if user has an enabled API key for a given provider */
  hasUserKey(userId: string, provider: string): Promise<boolean>;
  /** Find a user's BYOK model by slug */
  getUserModelBySlug?(userId: string, slug: string): Promise<UserModelData | null>;
}
