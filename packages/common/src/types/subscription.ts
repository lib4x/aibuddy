/**
 * 订阅类型定义
 */

import type { ModelTier } from "./ai";

export type SubscriptionSource = "manual" | "payment" | "trial" | "default";

export interface Subscription {
  id: string;
  tier: ModelTier;
  source: SubscriptionSource;
  startedAt: string;
  expiresAt: string | null;
}
