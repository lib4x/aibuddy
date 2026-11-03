import {
  expandAdminPermissions,
  type RbacDirectory,
  type RbacOrg,
  type RbacRuleView,
  type Role,
} from "@aibuddy/common";

export type DirectoryMember = RbacDirectory["users"][number];
export type DirectoryGrant = RbacDirectory["grants"][number];

export function getOrganizationPath(orgs: RbacOrg[], id: string): string {
  return (orgs.find((org) => org.id === id)?.path ?? "")
    .split("/")
    .filter(Boolean)
    .map((key) => orgs.find((org) => org.id === key)?.name ?? key)
    .join(" / ");
}

export function isInOrganization(member: DirectoryMember, id: string, orgs: RbacOrg[], children = true): boolean {
  return member.orgIds.some(
    (key) =>
      key === id ||
      (children &&
        !!orgs
          .find((org) => org.id === key)
          ?.path.split("/")
          .includes(id)),
  );
}

export function matchesOrganizationRule(member: DirectoryMember, rule: RbacRuleView, orgs: RbacOrg[]): boolean {
  return (
    member.status === "active" &&
    rule.enabled &&
    !rule.excludedUserIds.includes(member.id) &&
    isInOrganization(member, rule.orgId, orgs, rule.includeChildren)
  );
}

/** Presentation only. Server permission checks remain authoritative. */
export function computeMemberPermissions(grants: Pick<DirectoryGrant, "roleId">[], roles: Role[]): string[] {
  const held = roles.filter((role) => role.status === "active" && grants.some((grant) => grant.roleId === role.id));
  return [
    ...new Set(
      expandAdminPermissions(
        held.some((role) => role.isSystem && role.id === "admin")
          ? ["*:*"]
          : held.flatMap((role) => role.permissionIds),
      ),
    ),
  ];
}

export function computeMemberAttention(grants: DirectoryGrant[], now = Date.now()): "review" | "expiring" | undefined {
  if (grants.some((grant) => grant.reviewStatus === "needs_review")) return "review";
  if (
    grants.some(
      (grant) =>
        grant.expiresAt && Date.parse(grant.expiresAt) > now && Date.parse(grant.expiresAt) - now <= 7 * 86400000,
    )
  )
    return "expiring";
}

export interface MemberImpact {
  user: DirectoryMember;
  added: string[];
  removed: string[];
  retained: string[];
  manual: number;
}

/** Re-match the proposed relationship using the same catalog/dependency closure as the server. */
export function computeMembershipImpact(
  directory: RbacDirectory,
  roles: Role[],
  rules: RbacRuleView[],
  orgs: RbacOrg[],
  afterUsers: DirectoryMember[],
  afterOrgs = orgs,
): MemberImpact[] {
  return afterUsers.map((user) => {
    const grants = directory.grants.filter((grant) => grant.userId === user.id);
    const before = computeMemberPermissions(grants, roles);
    const manual = grants.filter((grant) => grant.source === "manual");
    const matched = rules.filter((rule) => matchesOrganizationRule(user, rule, afterOrgs));
    const after = user.status === "active" ? computeMemberPermissions([...manual, ...matched], roles) : [];
    return {
      user,
      added: after.filter((key) => !before.includes(key)),
      removed: before.filter((key) => !after.includes(key)),
      retained: before.filter((key) => after.includes(key)),
      manual: manual.length,
    };
  });
}

export function computeMovedOrganizations(orgs: RbacOrg[], id: string, parentId: string | null): RbacOrg[] {
  const node = orgs.find((org) => org.id === id)!;
  const prefix = `${orgs.find((org) => org.id === parentId)?.path ?? "/"}${id}/`;
  return orgs.map((org) =>
    org.id === id
      ? { ...org, parentId, path: prefix }
      : org.path.startsWith(node.path)
        ? { ...org, path: prefix + org.path.slice(node.path.length) }
        : org,
  );
}
