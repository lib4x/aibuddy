import { asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import { AppError } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { role, task, user, userRole, userSubscription } from "@/db/schemas";
import { toAdminUser } from "@/mappers/admin-mapper";

const log = createLogger("admin-user");

const USER_DETAIL_WITH = {
  roleMappings: { with: { role: true } },
  subscription: true,
  accounts: { limit: 1 },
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

      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(user)
        .where(conditions);

      const userIds = rows.map((r) => r.id);
      const taskCounts =
        userIds.length > 0
          ? await db
              .select({ userId: task.userId, cnt: count() })
              .from(task)
              .where(inArray(task.userId, userIds))
              .groupBy(task.userId)
          : [];
      const taskCountMap = new Map(taskCounts.map((r) => [r.userId, r.cnt]));

      return {
        items: rows.map((r) => toAdminUser(r, taskCountMap.get(r.id) ?? 0)),
        total,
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
      const [taskCountRow] = await db
        .select({ cnt: count() })
        .from(task)
        .where(eq(task.userId, id));
      return toAdminUser(row, taskCountRow?.cnt ?? 0);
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
