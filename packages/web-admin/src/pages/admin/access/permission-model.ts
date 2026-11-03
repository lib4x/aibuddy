import {
  ADMIN_ACTION_BINDINGS,
  ADMIN_API_BINDINGS,
  ADMIN_PAGE_BINDINGS,
  ADMIN_RESOURCE_BINDINGS,
  expandAdminPermissions,
  type Role,
} from "@aibuddy/common";

/** Presentation reads the declarations used by the actual guards, never a second binding catalog. */
export function computePermissionBindings(permission: string) {
  const actions = Object.entries(ADMIN_ACTION_BINDINGS).filter(([, action]) => action.permission === permission);
  const resources = Object.values(ADMIN_RESOURCE_BINDINGS).filter((resource) => resource.permission === permission);
  const pages = [
    ...new Set([
      ...Object.entries(ADMIN_PAGE_BINDINGS)
        .filter(([, rule]) => rule.permissions.includes(permission))
        .map(([path]) => path),
      ...actions.map(([, action]) => action.page),
      ...resources.map((resource) => resource.page),
    ]),
  ];
  const apis = Object.values(ADMIN_API_BINDINGS).filter(
    (api) => !("retired" in api) && (api.permissions as readonly string[]).includes(permission),
  );
  return { actions, resources, pages, apis };
}
export function computeRolesWithPermission(roles: Role[], permission: string) {
  return roles
    .filter(
      (role) =>
        role.status === "active" &&
        ((role.id === "admin" && role.isSystem) || expandAdminPermissions(role.permissionIds).includes(permission)),
    )
    .map((role) => ({ role, inherited: role.id !== "admin" && !role.permissionIds.includes(permission) }));
}
