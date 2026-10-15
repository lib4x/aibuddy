import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import type { AdminUsersQuery } from "@aibuddy/common";

import type { Database } from "@/db";
import { rbacUserRole, task, user } from "@/db/schemas";
import { toAdminUser } from "@/mappers/admin-mapper";

export function createAdminUserRepository(db: Database) {
  return {
    async listUsers(query: AdminUsersQuery) {
      const { page, pageSize, search, role: roleName, sortBy, sortOrder } = query;
      const offset = (page - 1) * pageSize;

      const searchCondition = search
        ? or(ilike(user.email, `%${search}%`), ilike(user.name, `%${search}%`), ilike(user.username, `%${search}%`))
        : undefined;

      const conditions = and(
        searchCondition,
        // Filter by role code (role.id in new schema)
        roleName
          ? inArray(
              user.id,
              db
                .select({ userId: rbacUserRole.userId })
                .from(rbacUserRole)
                .where(eq(rbacUserRole.roleId, roleName)),
            )
          : undefined,
      );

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
        orderBy: [orderFn(orderCol), asc(user.id)],
        limit: pageSize,
        offset,
        with: { roleGrants: { with: { role: true } }, subscription: true, accounts: { limit: 1 } },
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
  };
}
