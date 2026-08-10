import type { UserProfile, UserRole } from "@aibuddy/common";

import type { role, user } from "@/db/schemas";

type UserRow = typeof user.$inferSelect;
type RoleRow = typeof role.$inferSelect;

// ---- DB -> API ----

export function toUserRole(row: RoleRow): UserRole {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName ?? row.name,
    level: row.level,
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
