import { eq, inArray } from "drizzle-orm";

import type { Database } from "@/db";
import { rbacRole, rbacUserRole, user, userSubscription } from "@/db/schemas";

export interface AdminUserUpdate {
  name?: string;
  isVerified?: boolean;
  roles?: string[];
  tier?: string;
}
export function createAdminUserAccessRepository(db: Database) {
  return {
    async update(
      id: string,
      data: AdminUserUpdate,
    ): Promise<"updated" | "missing_user" | "unknown_role" | "last_admin"> {
      return db.transaction(async (tx) => {
        // Lock the admin role row to serialize concurrent admin membership changes.
        if (data.roles !== undefined) {
          await tx.select({ id: rbacRole.id }).from(rbacRole).where(eq(rbacRole.id, "admin")).for("update");
        }
        const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.id, id)).for("update");
        if (!existing) return "missing_user";
        if (data.roles !== undefined) {
          const names = [...new Set(data.roles)];
          // role.id IS the code key
          const target =
            names.length > 0 ? await tx.select().from(rbacRole).where(inArray(rbacRole.id, names)).for("share") : [];
          if (target.length !== names.length) return "unknown_role";
          // Ensure at least one admin remains after the update
          const adminGrants = await tx
            .select({ userId: rbacUserRole.userId })
            .from(rbacUserRole)
            .where(eq(rbacUserRole.roleId, "admin"));
          if (!names.includes("admin") && adminGrants.some((a) => a.userId === id) && adminGrants.length <= 1) {
            return "last_admin";
          }
          // Replace all manual grants for this user
          await tx.delete(rbacUserRole).where(eq(rbacUserRole.userId, id));
          if (target.length) {
            await tx
              .insert(rbacUserRole)
              .values(target.map((r) => ({ userId: id, roleId: r.id, source: "manual" as const })));
          }
        }
        await tx
          .update(user)
          .set({ name: data.name, emailVerified: data.isVerified, updatedAt: new Date() })
          .where(eq(user.id, id));
        if (data.tier !== undefined) {
          const subscription = await tx.query.userSubscription.findFirst({ where: eq(userSubscription.userId, id) });
          if (subscription) {
            await tx
              .update(userSubscription)
              .set({ tier: data.tier, source: "manual", updatedAt: new Date() })
              .where(eq(userSubscription.id, subscription.id));
          } else {
            await tx.insert(userSubscription).values({ userId: id, tier: data.tier, source: "manual" });
          }
        }
        return "updated";
      });
    },
  };
}
