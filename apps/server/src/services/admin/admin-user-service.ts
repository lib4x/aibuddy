import { asc, desc, eq, ilike, or, sql } from "drizzle-orm";

import { AppError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { role, user, userRole, userSubscription } from "@/db/schemas";
import { toAdminUser } from "@/mappers/admin-mapper";

const log = createLogger("admin-user");

const USER_DETAIL_WITH = {
  roleMappings: { with: { role: true } },
  subscription: true,
} as const;

export function createAdminUserService(db: Database) {
  return {
    async listUsers(query: { page: number; pageSize: number; search?: string; sortBy: string; sortOrder: string }) {
      const { page, pageSize, search, sortBy, sortOrder } = query;
      const offset = (page - 1) * pageSize;

      const conditions = search
        ? or(ilike(user.email, `%${search}%`), ilike(user.name, `%${search}%`), ilike(user.username, `%${search}%`))
        : undefined;

      const orderFn = sortOrder === "asc" ? asc : desc;
      const orderCol =
        sortBy === "email"
          ? user.email
          : sortBy === "name"
            ? user.name
            : sortBy === "lastLoginAt"
              ? user.lastLoginAt
              : user.createdAt;

      const rows = await db.query.user.findMany({
        where: conditions,
        orderBy: orderFn(orderCol),
        limit: pageSize,
        offset,
        with: USER_DETAIL_WITH,
      });

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(user)
        .where(conditions);

      return {
        items: rows.map(toAdminUser),
        total: count,
        page,
        pageSize,
      };
    },

    async getUser(id: string) {
      const row = await db.query.user.findFirst({
        where: eq(user.id, id),
        with: USER_DETAIL_WITH,
      });
      if (!row) {
        log.error("admin.user.notFound", { userId: id });
        throw AppError.notFound("User not found");
      }
      return toAdminUser(row);
    },

    async updateUser(id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }) {
      const existing = await db.query.user.findFirst({ where: eq(user.id, id) });
      if (!existing) {
        log.error("admin.user.notFound", { userId: id });
        throw AppError.notFound("User not found");
      }

      // Update basic fields
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.isVerified !== undefined) updates.isVerified = data.isVerified;

      await db.update(user).set(updates).where(eq(user.id, id));
      log.info("admin.user.updated", { userId: id, fields: Object.keys(updates) });

      // Sync roles
      if (data.roles !== undefined) {
        await db.delete(userRole).where(eq(userRole.userId, id));
        if (data.roles.length > 0) {
          const targetRoles = await db.query.role.findMany({
            where: or(...data.roles.map((name) => eq(role.name, name))),
          });
          if (targetRoles.length > 0) {
            await db.insert(userRole).values(targetRoles.map((r) => ({ userId: id, roleId: r.id })));
          }
        }
      }

      // Upsert subscription tier
      if (data.tier !== undefined) {
        const existingSub = await db.query.userSubscription.findFirst({
          where: eq(userSubscription.userId, id),
        });
        if (existingSub) {
          await db
            .update(userSubscription)
            .set({ tier: data.tier, source: "manual", updatedAt: new Date() })
            .where(eq(userSubscription.id, existingSub.id));
        } else {
          await db.insert(userSubscription).values({ userId: id, tier: data.tier, source: "manual" });
        }
      }

      return null;
    },
  };
}
