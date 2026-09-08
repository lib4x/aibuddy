/**
 * 订阅类型定义
 */

import type { UserTier } from "./ai";

export type SubscriptionSource = "manual" | "payment" | "trial" | "default";

export interface Subscription {
  id: string;
  tier: UserTier;
  source: SubscriptionSource;
  startedAt: string;
  expiresAt: string | null;
}
