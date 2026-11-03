import assert from "node:assert/strict";
import { test } from "node:test";

import { newRuleSchema, rbacChangeSetSchema } from "@aibuddy/common";

import type {
  RbacRepository,
  RbacRuleRow,
  RbacUserRoleRow,
} from "../../../../packages/core/src/repositories/rbac-repository";
import { buildRbacChangeImpact } from "../../../../packages/core/src/services/rbac-change-impact";
import { previewRbacRule, synchronizeRbacRules } from "../../../../packages/core/src/services/rbac-rule-engine";
import { createRbacService } from "../../../../packages/core/src/services/rbac-service";

const now = new Date("2026-10-27T00:00:00Z");
function fixture() {
  let state = {
    version: 7,
    orgs: [
      { id: "root", name: "Root", parentId: null as string | null, path: "/root/", sort: 0 },
      { id: "a", name: "A", parentId: "root", path: "/root/a/", sort: 0 },
      { id: "child", name: "Child", parentId: "a", path: "/root/a/child/", sort: 0 },
      { id: "b", name: "B", parentId: "root", path: "/root/b/", sort: 0 },
    ],
    users: [
      { id: "one", name: "One", orgIds: ["child", "b"], status: "active" },
      { id: "two", name: "Two", orgIds: ["a"], status: "active" },
      { id: "parent", name: "Parent", orgIds: ["root"], status: "active" },
      { id: "inactive", name: "Inactive", orgIds: ["child"], status: "disabled" },
    ],
    roles: [
      { id: "reader", name: "Reader", description: "", status: "active", isSystem: false, updatedAt: now },
      { id: "admin", name: "Admin", description: "", status: "active", isSystem: true, updatedAt: now },
    ],
    rules: [
      {
        id: "r",
        name: "A readers",
        orgId: "a",
        roleId: "reader",
        includeChildren: true,
        enabled: true,
        excludedUserIds: [],
      },
    ] as RbacRuleRow[],
    grants: [] as RbacUserRoleRow[],
    permissions: ["users:read"],
    audit: [] as unknown[],
    request: {
      id: 1,
      authorId: "author",
      authorName: "Author",
      status: "submitted",
      baseVersion: 7,
      reason: "Review",
      reviewedBy: null as string | null,
      reviewedAt: null as Date | null,
      reviewReason: null as string | null,
      createdAt: now,
      updatedAt: now,
      itemCount: 0,
    },
    items: [] as { id: number; requestId: number; type: string; payload: unknown; status: string }[],
  };
  const grant = (userId: string, roleId: string, source: string, ruleId: string | null) => ({
    id: state.grants.length + 1,
    userId,
    roleId,
    source,
    ruleId,
    expiresAt: null,
    reason: null,
    grantedBy: null,
    grantedAt: now,
    reviewStatus: "ok",
  });
  const repo = {
    async transaction<T>(work: (tx: RbacRepository) => Promise<T>) {
      const snapshot = structuredClone(state);
      try {
        return await work(repo as unknown as RbacRepository);
      } catch (error) {
        state = snapshot;
        throw error;
      }
    },
    getVersion: async () => state.version,
    bumpVersion: async () => ++state.version,
    listOrgs: async () => state.orgs,
    findOrgById: async (id: string) => state.orgs.find((o) => o.id === id) ?? null,
    updateOrg: async (id: string, patch: object) => {
      Object.assign(state.orgs.find((o) => o.id === id)!, patch);
    },
    listUserSummaries: async () => state.users,
    findUserSummary: async (id: string) => state.users.find((u) => u.id === id) ?? null,
    setUserStatus: async (id: string, status: string) => {
      state.users.find((u) => u.id === id)!.status = status;
    },
    listUserRoles: async (id: string) => state.grants.filter((g) => g.userId === id),
    revokeAllUserRoles: async (id: string) => {
      const before = state.grants.length;
      state.grants = state.grants.filter((g) => g.userId !== id);
      return before - state.grants.length;
    },
    listRoles: async () => state.roles,
    findRoleById: async (id: string) => state.roles.find((r) => r.id === id) ?? null,
    listRules: async () => state.rules,
    findRuleById: async (id: string) => state.rules.find((r) => r.id === id) ?? null,
    upsertRule: async (rule: RbacRuleRow) => {
      state.rules = [...state.rules.filter((r) => r.id !== rule.id), rule];
    },
    getAllUserRoles: async () => state.grants,
    grantRoleByRule: async (user: string, role: string, rule: string) => {
      state.grants.push(grant(user, role, "rule", rule));
    },
    revokeRuleGrant: async (user: string, role: string, rule: string) => {
      state.grants = state.grants.filter(
        (g) => !(g.userId === user && g.roleId === role && g.source === "rule" && g.ruleId === rule),
      );
    },
    grantRoleManual: async (input: { userId: string; roleId: string }) => {
      state.grants.push(grant(input.userId, input.roleId, "manual", null));
    },
    listPermissionsForRole: async () => state.permissions,
    listRolePermissions: async () => state.permissions.map((permissionId) => ({ roleId: "reader", permissionId })),
    setRolePermissions: async (_id: string, keys: string[]) => {
      state.permissions = keys;
    },
    addOrgMember: async (org: string, user: string) => {
      const u = state.users.find((u) => u.id === user)!;
      if (!u.orgIds.includes(org)) u.orgIds.push(org);
    },
    removeOrgMember: async (org: string, user: string) => {
      const u = state.users.find((u) => u.id === user)!;
      u.orgIds = u.orgIds.filter((id) => id !== org);
    },
    getUserOrgIds: async (user: string) => state.users.find((u) => u.id === user)!.orgIds,
    markManualGrantsNeedsReview: async (id: string) => {
      state.grants
        .filter((grant) => grant.userId === id && grant.source === "manual")
        .forEach((grant) => {
          grant.reviewStatus = "needs_review";
        });
    },
    confirmManualGrantReview: async (userId: string, roleId: string) => {
      state.grants
        .filter((grant) => grant.userId === userId && grant.roleId === roleId && grant.source === "manual")
        .forEach((grant) => {
          grant.reviewStatus = "ok";
        });
    },
    writeAuditLog: async (entry: unknown) => {
      state.audit.push(entry);
    },
    getChangeRequestWithItems: async () => ({ request: state.request, items: state.items }),
    updateChangeRequestStatus: async (_id: number, status: string, review: { actorId: string; reason?: string }) => {
      state.request.status = status;
      state.request.reviewedBy = review.actorId;
      state.request.reviewedAt = now;
      state.request.reviewReason = review.reason ?? null;
    },
    setChangeItemStatus: async (_id: number, status: string) => {
      state.items.forEach((item) => (item.status = status));
    },
  };
  return {
    repo: repo as unknown as RbacRepository,
    get state() {
      return state;
    },
    grant,
  };
}

test("rule scope uses each membership's descendants, excludes ancestors and inactive or excluded users", async () => {
  const f = fixture();
  let result = await previewRbacRule(f.repo, f.state.rules[0]);
  assert.deepEqual(result.matchedUserIds, ["one", "two"]);
  result = await previewRbacRule(f.repo, { ...f.state.rules[0], includeChildren: false });
  assert.deepEqual(result.matchedUserIds, ["two"]);
  result = await previewRbacRule(f.repo, { ...f.state.rules[0], excludedUserIds: ["one"] });
  assert.deepEqual(result.matchedUserIds, ["two"]);
  await assert.rejects(previewRbacRule(f.repo, { ...f.state.rules[0], roleId: "admin" }), /administrator/);
});

test("rule synchronization preserves matching grant identity and other sources when disabled", async () => {
  const f = fixture();
  await synchronizeRbacRules(f.repo);
  const original = f.state.grants[0];
  await synchronizeRbacRules(f.repo);
  assert.equal(f.state.grants[0], original);
  f.state.grants.push(f.grant("one", "reader", "manual", null), f.grant("one", "reader", "rule", "other"));
  const preview = await previewRbacRule(f.repo, { ...f.state.rules[0], enabled: false });
  assert.deepEqual(preview.removedUserIds, ["one", "two"]);
  assert.deepEqual(preview.retainedUserIds, ["one"]);
  await createRbacService(f.repo).updateRuleAdmin("r", { enabled: false, expectedVersion: 7 }, "reviewer");
  assert.deepEqual(
    f.state.grants.map((g) => g.ruleId),
    [null, "other"],
  );
  assert.equal(f.state.version, 8);
});

test("organization cycle is rejected before any hierarchy or grant write", async () => {
  const f = fixture();
  await assert.rejects(
    createRbacService(f.repo).updateOrg("a", { parentId: "child", expectedVersion: 7 }, "reviewer"),
    /descendant/,
  );
  assert.equal(f.state.orgs.find((o) => o.id === "a")!.parentId, "root");
  assert.equal(f.state.version, 7);
});

test("membership transfer preserves unrelated memberships and manual grants; other members keep rule grants", async () => {
  const f = fixture();
  await synchronizeRbacRules(f.repo);
  f.state.grants.push(f.grant("one", "reader", "manual", null));
  await createRbacService(f.repo).changeMembership(
    { mode: "transfer", userIds: ["one"], sourceOrgId: "child", targetOrgId: "root", expectedVersion: 7 },
    "reviewer",
  );
  assert.deepEqual(f.state.users[0].orgIds, ["b", "root"]);
  assert(!f.state.grants.some((g) => g.userId === "one" && g.ruleId === "r"));
  assert(f.state.grants.some((g) => g.userId === "one" && g.source === "manual"));
  assert.equal(
    f.state.grants.find((grant) => grant.userId === "one" && grant.source === "manual")?.reviewStatus,
    "needs_review",
  );
  assert(f.state.grants.some((g) => g.userId === "two" && g.ruleId === "r"));
  await assert.rejects(
    createRbacService(f.repo).changeMembership(
      { mode: "remove", userIds: ["two"], sourceOrgId: "a", expectedVersion: 7 },
      "reviewer",
    ),
    /changed/,
  );
  assert.deepEqual(f.state.users[1].orgIds, ["a"]);
});

test("approval rejects protected roles without applying any request items", async () => {
  const f = fixture();
  f.state.items = [
    {
      id: 1,
      requestId: 1,
      type: "grant",
      payload: { roleId: "reader", permissionId: "users:update" },
      status: "pending",
    },
    {
      id: 2,
      requestId: 1,
      type: "grant",
      payload: { roleId: "admin", permissionId: "users:update" },
      status: "pending",
    },
  ];
  await assert.rejects(createRbacService(f.repo).approveChangeRequest(1, "reviewer"), /protected/i);
  assert.deepEqual(f.state.permissions, ["users:read"]);
  assert.equal(f.state.request.status, "submitted");
  assert.equal(f.state.items[0].status, "pending");
  assert.equal(f.state.version, 7);
});

test("approval rejects self review, stale version and incomplete dependencies without applying a request", async () => {
  const f = fixture(),
    service = createRbacService(f.repo);
  await assert.rejects(service.approveChangeRequest(1, "author"), /own changes/);
  f.state.request.baseVersion = 6;
  await assert.rejects(service.approveChangeRequest(1, "reviewer"), /refreshed draft/);
  f.state.request.baseVersion = 7;
  f.state.items = [
    {
      id: 1,
      requestId: 1,
      type: "revoke",
      payload: { roleId: "reader", permissionId: "users:read" },
      status: "pending",
    },
  ];
  f.state.permissions = ["users:read", "users:update"];
  await assert.rejects(service.approveChangeRequest(1, "reviewer"), /dependencies|prerequisites/);
  assert.deepEqual(f.state.permissions, ["users:read", "users:update"]);
  assert.equal(f.state.request.status, "submitted");
});

test("approval applies complete changes once; only author may withdraw and rejection needs a reason", async () => {
  const f = fixture(),
    service = createRbacService(f.repo);
  f.state.items = [
    {
      id: 1,
      requestId: 1,
      type: "grant",
      payload: { roleId: "reader", permissionId: "users:update" },
      status: "pending",
    },
  ];
  await assert.rejects(service.withdrawChangeRequest(1, "reviewer"), /Only author/);
  await assert.rejects(service.rejectChangeRequest(1, "reviewer", ""), /reason/);
  await service.approveChangeRequest(1, "reviewer");
  assert.deepEqual(f.state.permissions, ["users:read", "users:update"]);
  assert.equal(f.state.request.status, "applied");
  assert.equal(f.state.request.reviewedBy, "reviewer");
  assert(f.state.audit.some((entry) => (entry as { requestId?: number }).requestId === 1));
  assert.equal(f.state.items[0].status, "applied");
  assert.equal(f.state.version, 8);
  await assert.rejects(service.approveChangeRequest(1, "reviewer"), /no longer pending/);
});

test("draft API rejects application-owned permission creation and accepts real identifier formats", () => {
  assert.equal(
    rbacChangeSetSchema.safeParse({
      baseVersion: 1,
      reason: "",
      createdPermissions: [{ id: "invented:manage" }],
    }).success,
    false,
  );
  assert.equal(
    rbacChangeSetSchema.safeParse({
      baseVersion: 1,
      reason: "",
      createdRoles: [{ id: "support-team", name: "Support", description: "" }],
    }).success,
    true,
  );
});

test("disabled members cannot regain rule grants during a later organization synchronization", async () => {
  const f = fixture(),
    service = createRbacService(f.repo);
  await synchronizeRbacRules(f.repo);
  await service.onUserDisable("one", "reviewer");
  assert.equal(f.state.users[0].status, "disabled");
  await synchronizeRbacRules(f.repo);
  assert(!f.state.grants.some((g) => g.userId === "one"));
  assert(f.state.grants.some((g) => g.userId === "two"));
  await service.onUserJoin("one", "reviewer");
  assert(f.state.grants.some((g) => g.userId === "one" && g.ruleId === "r"));
  f.state.grants.push(f.grant("one", "admin", "manual", null));
  await assert.rejects(service.onUserDisable("one", "reviewer"), /administrator identities/);
  assert.equal(f.state.users[0].status, "active");
});

test("a storage failure after an earlier grant rolls back all writes and records a failed attempt", async () => {
  const f = fixture();
  f.state.items = [
    {
      id: 1,
      requestId: 1,
      type: "grant",
      payload: { roleId: "reader", permissionId: "users:update" },
      status: "pending",
    },
    {
      id: 2,
      requestId: 1,
      type: "grant",
      payload: { roleId: "reader", permissionId: "users:sessions:read" },
      status: "pending",
    },
  ];
  const write = f.repo.setRolePermissions.bind(f.repo);
  let calls = 0;
  f.repo.setRolePermissions = async (id, keys) => {
    calls++;
    if (calls === 2) throw new Error("storage unavailable");
    await write(id, keys);
  };
  await assert.rejects(createRbacService(f.repo).approveChangeRequest(1, "reviewer"), /storage unavailable/);
  assert.equal(calls, 2);
  assert.deepEqual(f.state.permissions, ["users:read"]);
  assert.equal(f.state.request.status, "submitted");
  assert.equal(f.state.version, 7);
  assert((f.state.audit as { action: string }[]).some((row) => row.action === "change_request.failed"));
});

test("deleting a legacy administrator rule cannot remove the last administrator identity", async () => {
  const f = fixture();
  f.state.rules[0].roleId = "admin";
  f.state.grants.push(f.grant("one", "admin", "rule", "r"));
  await assert.rejects(createRbacService(f.repo).deleteRuleAdmin("r", "reviewer"), /last administrator/);
  assert.equal(f.state.rules.length, 1);
  assert.equal(f.state.grants.length, 1);
  assert.equal(f.state.version, 7);
});

test("rejection and withdrawal keep item status, reviewer and reason consistent", async () => {
  for (const status of ["rejected", "withdrawn"]) {
    const f = fixture();
    f.state.items = [{ id: 1, requestId: 1, type: "grant", payload: {}, status: "pending" }];
    const service = createRbacService(f.repo);
    if (status === "rejected") await service.rejectChangeRequest(1, "reviewer", "Needs review");
    else await service.withdrawChangeRequest(1, "author", "Reworking");
    assert.equal(f.state.items[0].status, status);
    assert.equal(f.state.request.status, status);
    assert.equal(f.state.request.reviewedBy, status === "rejected" ? "reviewer" : "author");
    assert.equal(f.state.request.reviewReason, status === "rejected" ? "Needs review" : "Reworking");
    assert(f.state.audit.some((entry) => (entry as { requestId?: number }).requestId === 1));
  }
});

test("moving an organization flags only its subtree's manual grants; renaming does not trigger review", async () => {
  const f = fixture();
  f.state.grants.push(f.grant("one", "reader", "manual", null), f.grant("parent", "reader", "manual", null));
  const service = createRbacService(f.repo);
  await service.updateOrg("a", { name: "Renamed", expectedVersion: 7 }, "reviewer");
  assert(f.state.grants.every((grant) => grant.reviewStatus === "ok"));
  await service.updateOrg("a", { parentId: "b", expectedVersion: 8 }, "reviewer");
  assert.equal(f.state.grants.find((grant) => grant.userId === "one")?.reviewStatus, "needs_review");
  assert.equal(f.state.grants.find((grant) => grant.userId === "parent")?.reviewStatus, "ok");
});

test("manual grant review preserves grant provenance and refuses stale or rule-only review", async () => {
  const f = fixture(),
    service = createRbacService(f.repo);
  const grant = {
    ...f.grant("one", "reader", "manual", null),
    reviewStatus: "needs_review",
    reason: "Keep existing scope",
    expiresAt: new Date("2099-01-01"),
  };
  const before = structuredClone(grant);
  f.state.grants.push(grant);
  await assert.rejects(service.confirmGrantReview("one", "reader", 6, "reviewer"), /changed/);
  await service.confirmGrantReview("one", "reader", 7, "reviewer");
  assert.deepEqual(f.state.grants[0], { ...before, reviewStatus: "ok" });
  assert.equal(f.state.version, 8);
  assert.equal(f.state.audit.length, 1);
  await assert.rejects(service.confirmGrantReview("two", "reader", 8, "reviewer"), /no longer/);
  assert.equal(f.state.version, 8);
});

test("creating a disabled assignment rule agrees with its preview and stale saves change nothing", async () => {
  const f = fixture(),
    service = createRbacService(f.repo);
  const input = newRuleSchema.parse({
    name: "  Paused rule  ",
    orgId: "b",
    roleId: "reader",
    enabled: false,
    expectedVersion: 7,
  });
  const preview = await service.previewRule({ ...input, enabled: false });
  assert.deepEqual(preview.addedUserIds, []);
  const created = await service.createRuleAdmin(input, "reviewer");
  assert.equal(created.enabled, false);
  assert.equal(created.name, "Paused rule");
  assert(!f.state.grants.some((grant) => grant.ruleId === created.id));
  const before = structuredClone(f.state);
  await assert.rejects(
    service.updateRuleAdmin(created.id, { enabled: true, expectedVersion: preview.version }, "reviewer"),
    /preview again/,
  );
  assert.deepEqual(f.state, before);
  const next = await service.previewRule({
    ruleId: created.id,
    name: created.name,
    orgId: "b",
    roleId: "reader",
    enabled: true,
  });
  assert.deepEqual(next.addedUserIds, ["one"]);
  await service.updateRuleAdmin(created.id, { enabled: true, expectedVersion: next.version }, "reviewer");
  assert(f.state.grants.some((grant) => grant.userId === "one" && grant.ruleId === created.id));
  await assert.rejects(
    service.previewRule({ ruleId: "missing", name: "Missing", orgId: "b", roleId: "reader", enabled: true }),
    /not found/,
  );
});

test("assignment preview compares effective capabilities across different roles and ignores expired sources", async () => {
  const f = fixture();
  f.state.roles.push({
    id: "backup",
    name: "Backup",
    description: "",
    status: "active",
    isSystem: false,
    updatedAt: now,
  });
  f.repo.listRolePermissions = async () => [
    { roleId: "reader", permissionId: "users:read" },
    { roleId: "backup", permissionId: "users:update" },
    { roleId: "backup", permissionId: "users:read" },
  ];
  await synchronizeRbacRules(f.repo);
  f.state.grants.push(f.grant("one", "backup", "manual", null));
  const expired = f.grant("two", "backup", "manual", null);
  f.state.grants.push({ ...expired, expiresAt: new Date(0) } as RbacUserRoleRow);
  const before = structuredClone(f.state);
  const result = await previewRbacRule(f.repo, { ...f.state.rules[0], enabled: false });
  assert.deepEqual(result.retainedUserIds, ["one"]);
  assert.deepEqual(
    result.memberChanges.find((item) => item.userId === "one"),
    { userId: "one", addedPermissionIds: [], removedPermissionIds: [] },
  );
  assert.deepEqual(result.memberChanges.find((item) => item.userId === "two")?.removedPermissionIds, ["users:read"]);
  assert.deepEqual(f.state, before, "preview must not mutate any grants or configuration");
  const switched = await previewRbacRule(f.repo, { ...f.state.rules[0], roleId: "backup" });
  assert.deepEqual(switched.addedUserIds, ["one", "two"]);
  assert.deepEqual(switched.removedUserIds, ["one", "two"]);
  assert.deepEqual(switched.retainedUserIds, ["one", "two"]);
  assert(switched.memberChanges.find((item) => item.userId === "two")?.addedPermissionIds.includes("users:update"));
});

test("change impact simulates combined role and manual-source changes without writes", async () => {
  const f = fixture();
  await synchronizeRbacRules(f.repo);
  f.state.grants.push(f.grant("one", "reader", "manual", null));
  const before = structuredClone(f.state);
  const result = await buildRbacChangeImpact(f.repo, {
    baseVersion: 7,
    reason: "Change",
    rolePermissions: { grant: [{ roleId: "reader", permissionId: "users:update" }], revoke: [] },
    manualGrants: { assign: [], unassign: [{ userId: "one", roleId: "reader" }] },
  });
  assert.equal(result.affectedUsers, 2);
  assert.deepEqual(result.addedPermissionIds, ["users:update"]);
  assert.deepEqual(result.removedPermissionIds, []);
  assert.deepEqual(f.state, before);
  const removal = await buildRbacChangeImpact(f.repo, {
    baseVersion: 6,
    reason: "Remove one source",
    manualGrants: { assign: [], unassign: [{ userId: "one", roleId: "reader" }] },
  });
  assert.equal(removal.stale, true);
  assert.equal(removal.members[0].userId, "one");
  assert.deepEqual(removal.members[0].removedPermissionIds, []);
});

test("reviewed preview version is enforced before any approval writes", async () => {
  const f = fixture();
  f.state.items = [
    {
      id: 1,
      requestId: 1,
      type: "grant",
      payload: { roleId: "reader", permissionId: "tasks:read" },
      status: "pending",
    },
  ];
  await assert.rejects(
    createRbacService(f.repo).approveChangeRequest(1, "reviewer", { expectedVersion: 6 }),
    /Authorization changed/,
  );
  assert.equal(f.state.request.status, "submitted");
  assert.deepEqual(f.state.permissions, ["users:read"]);
});

test("preview follows approval ordering when a grant is both added and removed", async () => {
  const f = fixture();
  await synchronizeRbacRules(f.repo);
  const result = await buildRbacChangeImpact(f.repo, {
    baseVersion: 7,
    reason: "Conflicting changes",
    rolePermissions: {
      grant: [{ roleId: "reader", permissionId: "users:read" }],
      revoke: [{ roleId: "reader", permissionId: "users:read" }],
    },
    manualGrants: {
      assign: [{ userId: "parent", roleId: "reader" }],
      unassign: [{ userId: "parent", roleId: "reader" }],
    },
  });
  assert.deepEqual(result.addedPermissionIds, []);
  assert.deepEqual(result.removedPermissionIds, ["users:read"]);
  assert.deepEqual(result.members.find((member) => member.userId === "parent")?.addedPermissionIds, []);
});
