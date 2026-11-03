import { expandAdminPermissions, type RbacRulePreview } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import type {
  RbacOrgRow,
  RbacRepository,
  RbacRolePermissionRow,
  RbacRoleRow,
  RbacRuleRow,
  RbacUserRoleRow,
  RbacUserSummaryRow,
} from "../repositories/rbac-repository";

interface RuleState {
  orgs: RbacOrgRow[];
  users: RbacUserSummaryRow[];
  grants: RbacUserRoleRow[];
  roles: RbacRoleRow[];
  permissions: RbacRolePermissionRow[];
  version: number;
}
async function loadRuleState(repo: RbacRepository): Promise<RuleState> {
  const [orgs, users, grants, roles, version, permissions] = await Promise.all([
    repo.listOrgs(),
    repo.listUserSummaries(),
    repo.getAllUserRoles(),
    repo.listRoles(),
    repo.getVersion(),
    repo.listRolePermissions(),
  ]);
  return { orgs, users, grants, roles, version, permissions };
}
function buildRulePreview(state: RuleState, rule: RbacRuleRow): RbacRulePreview {
  const orgs = new Map(state.orgs.map((org) => [org.id, org]));
  if (!orgs.has(rule.orgId)) throw AppError.notFound("Organization not found");
  const role = state.roles.find((role) => role.id === rule.roleId);
  if (!role || role.status !== "active") throw AppError.validation("Role is unavailable");
  if (role.id === "admin") throw AppError.forbidden("Rules cannot grant the protected administrator identity");
  const excluded = new Set(rule.excludedUserIds);
  const matched = state.users
    .filter(
      (user) =>
        user.status === "active" &&
        !excluded.has(user.id) &&
        user.orgIds.some((id) =>
          rule.includeChildren ? orgs.get(id)?.path.split("/").includes(rule.orgId) : id === rule.orgId,
        ),
    )
    .map((user) => user.id);
  const current = state.grants.filter((grant) => grant.ruleId === rule.id && grant.source === "rule");
  const currentUsers = new Set(current.filter((grant) => grant.roleId === rule.roleId).map((grant) => grant.userId));
  const next = new Set(rule.enabled ? matched : []);
  const removed = current.filter((grant) => grant.roleId !== rule.roleId || !next.has(grant.userId));
  const now = Date.now();
  const addedUserIds = [...next].filter((id) => !currentUsers.has(id));
  const removedUserIds = [...new Set(removed.map((grant) => grant.userId))];
  const memberChanges = [...new Set([...addedUserIds, ...removedUserIds])].map((userId) => {
    const held = state.grants.filter(
      (grant) => grant.userId === userId && (!grant.expiresAt || grant.expiresAt.getTime() > now),
    );
    const beforeRoles = held.map((grant) => grant.roleId);
    const afterRoles = held
      .filter((grant) => !(grant.source === "rule" && grant.ruleId === rule.id))
      .map((grant) => grant.roleId);
    if (next.has(userId)) afterRoles.push(rule.roleId);
    const capabilities = (ids: string[]) => {
      if (state.users.find((user) => user.id === userId)?.status !== "active") return [];
      const active = state.roles.filter((role) => role.status === "active" && ids.includes(role.id));
      if (active.some((role) => role.id === "admin")) return ["*:*"];
      return expandAdminPermissions(
        state.permissions
          .filter((permission) => active.some((role) => role.id === permission.roleId))
          .map((permission) => permission.permissionId),
      );
    };
    const before = capabilities(beforeRoles),
      after = capabilities(afterRoles);
    return {
      userId,
      addedPermissionIds: after.filter((key) => !before.includes(key) && !before.includes("*:*")),
      removedPermissionIds: before.filter((key) => !after.includes(key) && !after.includes("*:*")),
    };
  });
  return {
    version: state.version,
    matchedUserIds: matched,
    grantedUserIds: [...new Set(current.map((grant) => grant.userId))],
    addedUserIds,
    removedUserIds,
    retainedUserIds: memberChanges
      .filter((change) => removedUserIds.includes(change.userId) && !change.removedPermissionIds.length)
      .map((change) => change.userId),
    memberChanges,
  };
}
/** Caller holds the administration transaction when the preview will be used for saving. */
export async function previewRbacRule(repo: RbacRepository, rule: RbacRuleRow): Promise<RbacRulePreview> {
  return buildRulePreview(await loadRuleState(repo), rule);
}
/** Match all rules against one snapshot, preserving unchanged grants and unrelated sources. Caller owns the transaction. */
export async function synchronizeRbacRules(repo: RbacRepository, ruleIds?: string[]): Promise<void> {
  const [state, rules] = await Promise.all([loadRuleState(repo), repo.listRules()]);
  for (const rule of rules.filter((item) => !ruleIds || ruleIds.includes(item.id))) {
    const preview = buildRulePreview(state, rule),
      matched = new Set(preview.matchedUserIds);
    for (const grant of state.grants.filter((grant) => grant.source === "rule" && grant.ruleId === rule.id)) {
      if (!rule.enabled || grant.roleId !== rule.roleId || !matched.has(grant.userId))
        await repo.revokeRuleGrant(grant.userId, grant.roleId, rule.id);
    }
    if (rule.enabled)
      for (const userId of preview.addedUserIds) await repo.grantRoleByRule(userId, rule.roleId, rule.id);
  }
}
