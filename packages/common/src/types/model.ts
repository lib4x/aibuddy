/**
 * 模型类型定义
 */

import type { ModelTier, ReasoningEffort } from "./ai";
import type { OverageStrategy } from "./credit";

export type ModelSource = "platform" | "byok";

/**
 * 精简、可序列化的模型描述符 —— 把实例化模型用的 id 与其 context window 打包。
 * 不含 {@link Model} 的定价 / 能力,也不含 `ResolvedModel` 的 `providerKey`,故可安全跨层传递、
 * 序列化进 job payload。对话模型与压缩模型共用,让各自都知道自己的 window。
 */
export interface ModelRef {
  /** 传给 `createModel` 的模型 id(平台模型为 gateway id)。 */
  id: string;
  /** catalog slug(已知时)—— 用于日志 / 重解析。 */
  slug?: string;
  /** 模型的 context window,单位 token。 */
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
  /** Price per 1M cache-write (creation) tokens. 0 = unset → cost falls back to a multiple of inputPrice. */
  cacheWritePrice: number;
  /** Price per 1M cache-read (hit) tokens. 0 = unset → cost falls back to a multiple of inputPrice. */
  cacheReadPrice: number;
  threshold: number;
  minTier: ModelTier;
  capabilities: Record<string, boolean>;
  /**
   * 思考档位 —— 模型的属性,由 admin(平台模型)/ 用户(BYOK)在模型行上配置,而非前端逐轮开关。
   * `"none"` = 不思考;其余为开启并指定 effort;`"provider-default"` = 跟随模型默认。
   * agent 层从这里派生 RuntimeConfig.reasoning。
   */
  reasoningEffort: ReasoningEffort;
  enabled: boolean;
  source: ModelSource;
}

/** Input for creating (or upserting) a user's BYOK model. */
export interface CreateUserModelInput {
  provider: string;
  modelId: string;
  displayName: string;
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  cacheWritePrice?: number;
  cacheReadPrice?: number;
  reasoningEffort?: ReasoningEffort;
}

/** Input for updating a user's BYOK model — every field optional (partial patch). */
export interface UpdateUserModelInput {
  modelId?: string;
  displayName?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPrice?: number;
  outputPrice?: number;
  cacheWritePrice?: number;
  cacheReadPrice?: number;
  reasoningEffort?: ReasoningEffort;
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
