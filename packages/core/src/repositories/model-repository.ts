import type {
  CreateUserModelInput,
  Model,
  ModelTier,
  ReasoningEffort,
  UpdateUserModelInput,
} from "@aibuddy/common";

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
  /** List a user's BYOK models (mapped as Model, source "byok"). */
  listUserModels(userId: string): Promise<Model[]>;
  /** Create (or upsert) a user's BYOK model; returns the stored Model. */
  addUserModel(userId: string, input: CreateUserModelInput): Promise<Model>;
  /** Update a user's BYOK model by id; returns null when no matching row exists. */
  updateUserModel(userId: string, id: string, input: UpdateUserModelInput): Promise<Model | null>;
  /** Remove a user's BYOK model by id (no-op when absent). */
  removeUserModel(userId: string, id: string): Promise<void>;
}
