import {
  ADMIN_SENSITIVE_PERMISSIONS,
  expandAdminPermissions,
  type RbacChangeSet,
  type RbacChangeSetPreview,
} from "@aibuddy/common";

import type { RbacRepository } from "../repositories/rbac-repository";

/** Simulate the approval's final state without writing grants or configuration. Caller owns the transaction. */
export async function buildRbacChangeImpact(
  repo: RbacRepository,
  changes: RbacChangeSet,
): Promise<RbacChangeSetPreview> {
  const [users, orgs, storedRoles, storedPermissions, storedRules, grants, version] = await Promise.all([
    repo.listUserSummaries(),
    repo.listOrgs(),
    repo.listRoles(),
    repo.listRolePermissions(),
    repo.listRules(),
    repo.getAllUserRoles(),
    repo.getVersion(),
  ]);
  const now = Date.now();
  const roles = [
    ...storedRoles,
    ...(changes.createdRoles ?? []).map((role) => ({
      ...role,
      status: "active",
      isSystem: false,
      updatedAt: new Date(now),
    })),
  ];
  const permissions = [...storedPermissions, ...(changes.rolePermissions?.grant ?? [])].filter(
    (entry) =>
      !changes.rolePermissions?.revoke.some(
        (change) => change.roleId === entry.roleId && change.permissionId === entry.permissionId,
      ),
  );
  const rules = new Map(storedRules.map((rule) => [rule.id, rule]));
  [...(changes.rules?.create ?? []), ...(changes.rules?.update ?? [])].forEach((rule, index) => {
    const id = rule.id ?? `preview-rule-${index}`;
    rules.set(id, {
      ...rule,
      id,
      includeChildren: rule.includeChildren ?? true,
      excludedUserIds: rule.excludedUserIds ?? [],
    });
  });
  for (const id of changes.rules?.disable ?? []) {
    const rule = rules.get(id);
    if (rule) rules.set(id, { ...rule, enabled: false });
  }
  type Grant = Pick<(typeof grants)[number], "userId" | "roleId" | "source" | "ruleId" | "expiresAt">;
  const live = (grant: Grant) => !grant.expiresAt || grant.expiresAt.getTime() > now;
  const beforeGrants: Grant[] = grants.filter(live);
  let afterGrants: Grant[] = beforeGrants.filter((grant) => grant.source !== "rule");
  for (const change of changes.manualGrants?.assign ?? []) {
    afterGrants = afterGrants.filter(
      (grant) => !(grant.source === "manual" && grant.userId === change.userId && grant.roleId === change.roleId),
    );
    const grant = {
      ...change,
      source: "manual",
      ruleId: null,
      expiresAt: change.expiresAt ? new Date(change.expiresAt) : null,
    };
    if (live(grant)) afterGrants.push(grant);
  }
  for (const change of changes.manualGrants?.unassign ?? [])
    afterGrants = afterGrants.filter(
      (grant) => !(grant.source === "manual" && grant.userId === change.userId && grant.roleId === change.roleId),
    );
  for (const rule of rules.values())
    if (rule.enabled)
      for (const user of users) {
        if (
          user.status === "active" &&
          !rule.excludedUserIds.includes(user.id) &&
          user.orgIds.some((id) =>
            rule.includeChildren
              ? orgs
                  .find((org) => org.id === id)
                  ?.path.split("/")
                  .includes(rule.orgId)
              : id === rule.orgId,
          )
        )
          afterGrants.push({ userId: user.id, roleId: rule.roleId, source: "rule", ruleId: rule.id, expiresAt: null });
      }
  const touchedRoles = new Set(
    [...(changes.rolePermissions?.grant ?? []), ...(changes.rolePermissions?.revoke ?? [])].map(
      (change) => change.roleId,
    ),
  );
  const touchedUsers = new Set(
    [...(changes.manualGrants?.assign ?? []), ...(changes.manualGrants?.unassign ?? [])].map((change) => change.userId),
  );
  const sourceKey = (grant: Grant) => JSON.stringify([grant.roleId, grant.source, grant.ruleId, grant.expiresAt]);
  const members = users.flatMap((user) => {
    const before = beforeGrants.filter((grant) => grant.userId === user.id),
      after = afterGrants.filter((grant) => grant.userId === user.id);
    const beforeKeys = new Set(before.map(sourceKey)),
      afterKeys = new Set(after.map(sourceKey));
    if (
      !touchedUsers.has(user.id) &&
      !before.some((grant) => touchedRoles.has(grant.roleId)) &&
      beforeKeys.size === afterKeys.size &&
      [...beforeKeys].every((key) => afterKeys.has(key))
    )
      return [];
    const capabilities = (
      sources: Grant[],
      availableRoles: typeof storedRoles,
      availablePermissions: typeof storedPermissions,
    ) => {
      if (user.status !== "active") return [];
      const ids = new Set(
        availableRoles
          .filter((role) => role.status === "active" && sources.some((grant) => grant.roleId === role.id))
          .map((role) => role.id),
      );
      return ids.has("admin")
        ? ["*:*"]
        : expandAdminPermissions(
            availablePermissions
              .filter((permission) => ids.has(permission.roleId))
              .map((permission) => permission.permissionId),
          );
    };
    const oldKeys = capabilities(before, storedRoles, storedPermissions),
      nextKeys = capabilities(after, roles, permissions);
    return [
      {
        userId: user.id,
        name: user.name,
        addedPermissionIds: nextKeys.filter((key) => !oldKeys.includes(key) && !oldKeys.includes("*:*")),
        removedPermissionIds: oldKeys.filter((key) => !nextKeys.includes(key) && !nextKeys.includes("*:*")),
      },
    ];
  });
  const grantChanges = [...(changes.rolePermissions?.grant ?? []), ...(changes.rolePermissions?.revoke ?? [])];
  const highRiskItems = grantChanges.filter((change) =>
    ADMIN_SENSITIVE_PERMISSIONS.includes(change.permissionId),
  ).length;
  const hasRuleChange = !!(
    changes.rules?.create.length ||
    changes.rules?.update.length ||
    changes.rules?.disable.length
  );
  return {
    version,
    stale: version !== changes.baseVersion,
    items:
      (changes.createdRoles?.length ?? 0) +
      (changes.createdPermissions?.length ?? 0) +
      grantChanges.length +
      (changes.rules?.create.length ?? 0) +
      (changes.rules?.update.length ?? 0) +
      (changes.rules?.disable.length ?? 0) +
      (changes.manualGrants?.assign.length ?? 0) +
      (changes.manualGrants?.unassign.length ?? 0),
    affectedUsers: members.length,
    affectedUserIds: members.map((member) => member.userId),
    highRiskItems,
    approver: highRiskItems || hasRuleChange ? "security" : "rbac_manager",
    members,
    addedPermissionIds: [...new Set(members.flatMap((member) => member.addedPermissionIds))],
    removedPermissionIds: [...new Set(members.flatMap((member) => member.removedPermissionIds))],
  };
}
