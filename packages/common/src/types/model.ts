/**
 * 模型类型定义
 */

import type { ModelTier } from "./ai";
import type { OverageStrategy } from "./credit";

export type ModelSource = "platform" | "byok";

/**
 * Slim, serializable model descriptor — pairs the id used to instantiate the
 * model with its context window. Unlike {@link Model} (the full catalog row) it
 * carries no pricing / capabilities, and unlike `ResolvedModel` (service layer)
 * it carries NO `providerKey`, so it is safe to thread across layers and to
 * serialize into job payloads. Used for both the conversation model and the
 * compaction model so each knows its own window.
 */
export interface ModelRef {
  /** Model id passed to `createModel` (gateway id for platform models). */
  id: string;
  /** Catalog slug, when known — for logging / re-resolution. */
  slug?: string;
  /** The model's context window, in tokens. */
  contextWindow: number;
}

export interface Model {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  provider: string;
  providers: string[];
  /**
   * Full gateway routing id (e.g. "minimax/minimax-m2.7"). Required for
   * platform models — Vercel AI Gateway needs the `${provider}/${slug}` form.
   * `null` for BYOK / desktop models that don't go through the gateway.
   */
  gatewayModelId: string | null;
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
