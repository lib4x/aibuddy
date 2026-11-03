import { count, eq } from "drizzle-orm";

import { AppError } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import { getUserPermissions, getUserRoles } from "@/lib/user-roles";
import type { Database } from "@/db";
import { task, user } from "@/db/schemas";
import { toAdminUser } from "@/mappers/admin-mapper";
import { createAdminUserAccessRepository, type AdminUserUpdate } from "@/repositories/admin-user-access-repository";
import { createAdminUserRepository } from "@/repositories/admin-user-repository";

import { assertAdminUserUpdateAllowed } from "./admin-user-access";

const log = createLogger("admin-user");

const USER_DETAIL_WITH = {
  roleGrants: { with: { role: true } },
  subscription: true,
  accounts: { limit: 1 },
} as const;

export function createAdminUserService(db: Database) {
  const userRepository = createAdminUserRepository(db);
  return {
    listUsers: userRepository.listUsers,

    async getUser(id: string) {
      const row = await db.query.user.findFirst({
        where: eq(user.id, id),
        with: USER_DETAIL_WITH,
      });
      if (!row) {
        log.error("admin.user.notFound", { userId: id });
        throw AppError.notFound("User not found");
      }
      const [taskCountRow] = await db.select({ cnt: count() }).from(task).where(eq(task.userId, id));
      return toAdminUser(row, taskCountRow?.cnt ?? 0);
    },

    async updateUser(id: string, data: AdminUserUpdate, actorId: string) {
      const [permissions, actorRoles, targetRoles] = await Promise.all([
        getUserPermissions(actorId),
        getUserRoles(actorId),
        getUserRoles(id),
      ]);
      assertAdminUserUpdateAllowed({ permissions, roles: actorRoles }, targetRoles, data);
      const result = await createAdminUserAccessRepository(db).update(id, data);
      if (result === "missing_user") throw AppError.notFound("User not found");
      if (result === "unknown_role") throw AppError.validation("Unknown role");
      if (result === "last_admin") throw AppError.forbidden("The last system administrator cannot be removed");
      log.info("admin.user.updated", { actorId, userId: id, fields: Object.keys(data), roles: data.roles });
      return null;
    },
  };
}
