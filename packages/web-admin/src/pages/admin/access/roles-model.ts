import { expandAdminPermissions, type RbacChangeSet, type RbacDirectory, type Role } from "@aibuddy/common";

import { computeMemberPermissions, type MemberImpact } from "./people-model";

export function computeRolePermissions(role: Role, draft?: RbacChangeSet): string[] {
  if (role.isSystem && role.id === "admin") return expandAdminPermissions(["*:*"]);
  const grants =
    draft?.rolePermissions?.grant.filter((change) => change.roleId === role.id).map((change) => change.permissionId) ??
    [];
  const revoked = new Set(
    draft?.rolePermissions?.revoke.filter((change) => change.roleId === role.id).map((change) => change.permissionId),
  );
  return [...new Set([...role.permissionIds, ...grants])].filter((key) => !revoked.has(key));
}

export function computeRolePermissionChanges(role: Role, keys: string[], baseVersion: number): RbacChangeSet {
  return {
    baseVersion,
    reason: "",
    rolePermissions: {
      grant: keys
        .filter((key) => !role.permissionIds.includes(key))
        .map((permissionId) => ({ roleId: role.id, permissionId })),
      revoke: role.permissionIds
        .filter((key) => !keys.includes(key))
        .map((permissionId) => ({ roleId: role.id, permissionId })),
    },
  };
}

export function computeRoleImpact(
  directory: RbacDirectory,
  roles: Role[],
  roleId: string,
  keys: string[],
): MemberImpact[] {
  const afterRoles = roles.map((role) => (role.id === roleId ? { ...role, permissionIds: keys } : role));
  return directory.users
    .filter((user) => directory.grants.some((grant) => grant.userId === user.id && grant.roleId === roleId))
    .map((user) => {
      const sources = directory.grants.filter((grant) => grant.userId === user.id);
      const before = computeMemberPermissions(sources, roles),
        after = computeMemberPermissions(sources, afterRoles);
      return {
        user,
        added: after.filter((key) => !before.includes(key)),
        removed: before.filter((key) => !after.includes(key)),
        retained: before.filter((key) => after.includes(key)),
        manual: sources.filter((grant) => grant.source === "manual").length,
      };
    });
}
