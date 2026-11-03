import assert from "node:assert/strict";
import { test } from "node:test";

import type { RbacChangeSet, RbacDirectory, Role } from "@aibuddy/common";

import { computeRoleImpact, computeRolePermissionChanges, computeRolePermissions } from "./roles-model";

const roles: Role[] = [
  {
    id: "reader",
    name: "Reader",
    description: "",
    purpose: "Read records",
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
    permissionIds: ["users:read", "users:update"],
    userCount: 1,
  },
];
const draft: RbacChangeSet = {
  baseVersion: 7,
  reason: "",
  rolePermissions: {
    grant: [
      { roleId: "reader", permissionId: "tasks:read" },
      { roleId: "editor", permissionId: "analytics:read" },
    ],
    revoke: [{ roleId: "reader", permissionId: "users:read" }],
  },
};

test("role permission projection and writes remain scoped to the selected role", () => {
  assert.deepEqual(computeRolePermissions(roles[0], draft), ["tasks:read"]);
  assert.deepEqual(computeRolePermissions(roles[1], draft), ["users:read", "users:update", "analytics:read"]);
  const next = computeRolePermissionChanges(roles[0], ["tasks:read"], 7);
  assert.deepEqual(next.rolePermissions, {
    grant: [{ roleId: "reader", permissionId: "tasks:read" }],
    revoke: [{ roleId: "reader", permissionId: "users:read" }],
  });
});

test("role impact deduplicates members and distinguishes revoked sources from effective capability loss", () => {
  const grant = {
    id: 1,
    userId: "one",
    roleId: "reader",
    source: "rule" as const,
    ruleId: "r",
    expiresAt: null,
    reason: null,
    grantedBy: null,
    grantedAt: "2026-10-28T00:00:00Z",
    reviewStatus: "ok" as const,
  };
  const directory: RbacDirectory = {
    version: 7,
    users: [{ id: "one", name: "One", orgIds: [], status: "active" }],
    grants: [
      grant,
      { ...grant, id: 2, source: "manual", ruleId: null },
      { ...grant, id: 3, roleId: "editor", ruleId: "other" },
    ],
  };
  const result = computeRoleImpact(directory, roles, "reader", ["tasks:read"]);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].removed, []);
  assert.deepEqual(result[0].added, ["tasks:read"]);
  assert(result[0].retained.includes("users:read"));
  assert.equal(
    computeRoleImpact({ ...directory, grants: directory.grants.slice(0, 2) }, roles, "reader", [])[0].removed[0],
    "users:read",
  );
});
