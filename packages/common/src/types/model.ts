/**
 * 模型类型定义
 */

import type { ModelTier } from "./ai";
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
