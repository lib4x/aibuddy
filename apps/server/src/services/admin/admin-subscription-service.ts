import { eq } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { userSubscription } from "@/db/schemas";

const log = createLogger("admin-subscription");

export function createAdminSubscriptionService(db: Database) {
  return {
    async setSubscription(data: { userId: string; tier: string; source?: string; expiresAt?: string }) {
      const existing = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, data.userId),
      });

      if (existing) {
        await db
          .update(userSubscription)
          .set({
            tier: data.tier,
            source: data.source ?? "manual",
            expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
            updatedAt: new Date(),
          })
          .where(eq(userSubscription.id, existing.id));
      } else {
        await db.insert(userSubscription).values({
          userId: data.userId,
          tier: data.tier,
          source: data.source ?? "manual",
          expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
        });
      }
      log.info("admin.subscription.set", { userId: data.userId, tier: data.tier });

      return null;
    },
  };
}
