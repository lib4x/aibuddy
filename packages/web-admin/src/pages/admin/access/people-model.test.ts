import assert from "node:assert/strict";
import { test } from "node:test";

import type { RbacDirectory, RbacOrg, RbacRuleView, Role } from "@aibuddy/common";

import {
  computeMemberAttention,
  computeMembershipImpact,
  computeMovedOrganizations,
  getOrganizationPath,
  isInOrganization,
  matchesOrganizationRule,
} from "./people-model";

const orgs: RbacOrg[] = [
  { id: "a", name: "A", path: "/a/", parentId: null, sort: 0 },
  { id: "child", name: "Child", path: "/a/child/", parentId: "a", sort: 0 },
  { id: "b", name: "B", path: "/b/", parentId: null, sort: 0 },
];
const member = { id: "one", name: "One", status: "active", orgIds: ["child", "b"] };
const roles: Role[] = [
  {
    id: "reader",
    name: "Reader",
    description: "",
    status: "active",
    isSystem: false,
    permissionIds: ["users:read"],
    userCount: 1,
  },
  {
    id: "editor",
    name: "Editor",
    description: "",
    status: "active",
    isSystem: false,
    permissionIds: ["users:update"],
    userCount: 0,
  },
];
const rule: RbacRuleView = {
  id: "r",
  name: "Readers",
  orgId: "a",
  orgName: "A",
  roleId: "reader",
  roleName: "Reader",
  includeChildren: true,
  enabled: true,
  excludedUserIds: [],
  grantCount: 1,
};
const directory: RbacDirectory = {
  version: 7,
  users: [member],
  grants: [
    {
      id: 1,
      userId: "one",
      roleId: "reader",
      source: "rule",
      ruleId: "r",
      expiresAt: null,
      reason: null,
      grantedBy: null,
      grantedAt: "2026-10-28T00:00:00Z",
      reviewStatus: "ok",
    },
  ],
};

test("organization scope deduplicates multi-memberships and matches rule exclusions and descendant settings", () => {
  assert(isInOrganization(member, "a", orgs));
  assert(!isInOrganization(member, "a", orgs, false));
  assert(!matchesOrganizationRule(member, { ...rule, excludedUserIds: ["one"] }, orgs));
  assert(!matchesOrganizationRule({ ...member, status: "disabled" }, rule, orgs));
  assert(!matchesOrganizationRule(member, { ...rule, includeChildren: false }, orgs));
  assert.equal(getOrganizationPath(orgs, "child"), "A / Child");
});

test("relationship impact distinguishes lost sources from lost capabilities and preserves manual grants", () => {
  const after = [{ ...member, orgIds: ["b"] }];
  assert.deepEqual(computeMembershipImpact(directory, roles, [rule], orgs, after)[0].removed, ["users:read"]);
  const withManual = {
    ...directory,
    grants: [...directory.grants, { ...directory.grants[0], id: 2, source: "manual" as const, ruleId: null }],
  };
  const result = computeMembershipImpact(withManual, roles, [rule], orgs, after)[0];
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.retained, ["users:read"]);
  assert.equal(result.manual, 1);
});

test("adding an organization computes transitive permission prerequisites; inactive roles do not grant access", () => {
  const result = computeMembershipImpact(directory, roles, [{ ...rule, orgId: "b", roleId: "editor" }], orgs, [
    member,
  ])[0];
  assert.deepEqual(result.added, ["users:update"]);
  assert.deepEqual(result.removed, []);
  const disabled = computeMembershipImpact(
    directory,
    roles.map((role) => ({ ...role, status: "disabled" })),
    [rule],
    orgs,
    [member],
  )[0];
  assert.deepEqual(disabled.added, []);
});

test("organization move rewrites descendant paths while leaving unrelated organizations untouched", () => {
  const after = computeMovedOrganizations(orgs, "a", "b");
  assert.equal(after.find((org) => org.id === "child")?.path, "/b/a/child/");
  assert.equal(after.find((org) => org.id === "a")?.parentId, "b");
  assert.equal(orgs[0].path, "/a/");
  assert.equal(after[2], orgs[2]);
});

test("attention includes review and future expiries but ignores expired grants", () => {
  const now = Date.parse("2026-10-28T00:00:00Z");
  assert.equal(
    computeMemberAttention([{ ...directory.grants[0], expiresAt: "2026-10-30T00:00:00Z" }], now),
    "expiring",
  );
  assert.equal(computeMemberAttention([{ ...directory.grants[0], expiresAt: "2026-10-27T00:00:00Z" }], now), undefined);
  assert.equal(computeMemberAttention([{ ...directory.grants[0], reviewStatus: "needs_review" }], now), "review");
});
