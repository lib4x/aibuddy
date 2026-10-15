import type { UserProfile, UserRole } from "@aibuddy/common";

import type { rbacRole, user } from "@/db/schemas";

type UserRow = typeof user.$inferSelect;
type RoleRow = typeof rbacRole.$inferSelect;

// ---- DB -> API ----

export function toUserRole(row: RoleRow): UserRole {
  return {
    id: row.id,
    name: row.id,      // role code doubles as the name key
    displayName: row.name,
    level: 0,          // level removed in SPEC v2; default to 0 for API compat
  };
}

export function toUserProfile(row: UserRow, roles: RoleRow[]): UserProfile {
  return {
    id: row.id,
    email: row.email,
    username: row.username ?? null,
    name: row.name ?? null,
    avatar: row.image ?? null,
    isInvited: row.isInvited,
    isVerified: row.emailVerified,
    primaryAuthMethod: "credentials",
    roles: roles.map(toUserRole),
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  };
}
