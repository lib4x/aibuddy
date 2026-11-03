import assert from "node:assert/strict";
import { test } from "node:test";

import { rbacApproveSchema, rbacRejectSchema, type Role } from "@aibuddy/common";
import type { RequestFn } from "@aibuddy/app/api/request";

import { computeAuditResult, getAuditRequestId } from "../pages/admin/access/audit-model";
import { computeOrganizationLayout } from "../pages/admin/access/organization-chart-model";
import { computeOrganizationPickerRows } from "../pages/admin/access/organization-picker-model";
import { computeMemberPermissions } from "../pages/admin/access/people-model";
import { computePermissionBindings, computeRolesWithPermission } from "../pages/admin/access/permission-model";
import { computeRolePermissions } from "../pages/admin/access/roles-model";
import { createRbacModule } from "./rbac";

test("organization picker retains hierarchy while search resolves collapsed, same-name branches", () => {
  const orgs = [
    { id: "root", name: "Root", parentId: null, path: "/root/", sort: 0 },
    { id: "a", name: "Engineering", parentId: "root", path: "/root/a/", sort: 0 },
    { id: "b", name: "Operations", parentId: "root", path: "/root/b/", sort: 1 },
    { id: "one", name: "Support", parentId: "a", path: "/root/a/one/", sort: 0 },
    { id: "two", name: "Support", parentId: "b", path: "/root/b/two/", sort: 0 },
  ];
  assert.deepEqual(
    computeOrganizationPickerRows(orgs, [], "").map((row) => row.id),
    ["root"],
  );
  assert.deepEqual(
    computeOrganizationPickerRows(orgs, ["root", "a"], "").map((row) => [row.id, row.depth]),
    [
      ["root", 0],
      ["a", 1],
      ["one", 2],
      ["b", 1],
    ],
  );
  const matches = computeOrganizationPickerRows(orgs, [], "support");
  assert.equal(matches.length, 2);
  assert.deepEqual(
    matches.map((row) => row.path),
    ["Root / Engineering / Support", "Root / Operations / Support"],
  );
  assert(matches.every((row) => row.depth === 0));
  assert.equal(computeOrganizationPickerRows(orgs, [], "engineering / support")[0]?.id, "one");
  assert.equal(computeOrganizationPickerRows(orgs, [], "missing").length, 0);
});

test("organization chart centers parents and keeps expanded branches separate", () => {
  const orgs = [
    { id: "root", name: "Root", parentId: null, path: "/root/", sort: 0 },
    { id: "a", name: "A", parentId: "root", path: "/root/a/", sort: 0 },
    { id: "b", name: "B", parentId: "root", path: "/root/b/", sort: 1 },
    { id: "c", name: "C", parentId: "a", path: "/root/a/c/", sort: 0 },
    { id: "d", name: "D", parentId: "a", path: "/root/a/d/", sort: 1 },
  ];
  const full = computeOrganizationLayout(orgs, []);
  assert.equal(full.get("root")?.y, 96);
  assert.equal(full.get("a")?.y, 48);
  assert.equal(full.get("c")?.x, 640);
  assert.equal(full.get("b")?.y, 192);
  const collapsed = computeOrganizationLayout(orgs, ["a"]);
  assert.equal(collapsed.size, 3);
  assert(!collapsed.has("c"));
  assert.equal(collapsed.get("b")?.y, 96);
  assert.deepEqual(computeOrganizationLayout(orgs, []), full);
  assert.equal(orgs[2].parentId, "root");
});

test("change request client forwards list filters and the reviewed version", async () => {
  const calls: { path: string; body?: string }[] = [];
  const request: RequestFn = async <T>(path: string, options?: RequestInit): Promise<T> => {
    calls.push({ path, body: typeof options?.body === "string" ? options.body : undefined });
    return {} as T;
  };
  const client = createRbacModule(request);
  await client.listChangeRequests({
    page: 2,
    pageSize: 10,
    search: "访问 & 角色",
    authorId: "me",
    excludeAuthorId: "other",
    status: "submitted",
  });
  const query = new URL(calls[0].path, "https://example.test").searchParams;
  assert.equal(query.get("search"), "访问 & 角色");
  assert.equal(query.get("authorId"), "me");
  assert.equal(query.get("excludeAuthorId"), "other");
  assert.equal(query.get("page"), "2");
  await client.approveChangeRequest(8, { expectedVersion: 12, reason: "Reviewed" });
  assert.equal(calls[1].path, "/api/admin/rbac/change-requests/8/approve");
  assert.deepEqual(JSON.parse(calls[1].body!), { expectedVersion: 12, reason: "Reviewed" });
  assert(!rbacApproveSchema.safeParse({}).success);
  assert(!rbacRejectSchema.safeParse({ reason: "  " }).success);
  assert(!rbacRejectSchema.safeParse({ reason: "x".repeat(501) }).success);
});

test("audit queries serialize exact request links and translated action keys", async () => {
  let path = "";
  const request: RequestFn = async <T>(value: string): Promise<T> => {
    path = value;
    return {} as T;
  };
  await createRbacModule(request).listAuditLog({
    requestId: 77,
    search: "编辑角色",
    actionKeys: ["role_updated"],
    actorId: "one",
    targetType: "role",
    result: "success",
    since: "2026-10-01T00:00:00Z",
    page: 2,
    pageSize: 10,
  });
  const query = new URL(path, "https://example.test").searchParams;
  assert.equal(query.get("requestId"), "77");
  assert.equal(query.get("actionKeys"), "role_updated");
  assert.equal(query.get("search"), "编辑角色");
  assert.equal(query.get("actorId"), "one");
  assert.equal(query.get("page"), "2");
  assert.equal(computeAuditResult({ action: "change_request.failed" }), "failed");
  assert.equal(computeAuditResult({ action: "change_request.conflict" }), "conflict");
  assert.equal(computeAuditResult({ action: "role.updated" }), "success");
  assert.equal(getAuditRequestId({ requestId: 77, targetType: "role", targetId: "reader" }), 77);
  assert.equal(getAuditRequestId({ requestId: null, targetType: "change_request", targetId: "12" }), 12);
  assert.equal(getAuditRequestId({ requestId: null, targetType: "role", targetId: "12" }), undefined);
  assert.equal(getAuditRequestId({ requestId: null, targetType: "change_request", targetId: "12oops" }), undefined);
});

test("capability detail uses active effective roles and registered application scope", () => {
  const role = (id: string, permissionIds: string[], status: "active" | "disabled" = "active"): Role => ({
    id,
    name: id,
    permissionIds,
    status,
    isSystem: id === "admin",
    description: "",
    userCount: 0,
  });
  const roles = [
    role("direct", ["users:read"]),
    role("inherited", ["users:update"]),
    role("disabled", ["users:read"], "disabled"),
    role("unrelated", ["tasks:read"]),
    role("admin", []),
  ];
  const related = computeRolesWithPermission(roles, "users:read");
  assert.deepEqual(
    related.map(({ role }) => role.id),
    ["direct", "inherited", "admin"],
  );
  assert.equal(related.find(({ role }) => role.id === "inherited")?.inherited, true);
  assert.equal(related.find(({ role }) => role.id === "direct")?.inherited, false);
  const scope = computePermissionBindings("agents:manage");
  assert(scope.pages.includes("/admin/studio"));
  assert(scope.pages.includes("/admin/team-demo"));
  assert(scope.resources.some((resource) => resource.path === "/api/agent-teams"));
  assert(scope.apis.every((api) => !("retired" in api)));
  assert.deepEqual(computePermissionBindings("unregistered:permission").pages, []);
});

test("member access distinguishes empty roles from the protected administrator's full access", () => {
  const roles: Role[] = [
    { id: "guest", name: "Guest", description: "", isSystem: true, status: "active", permissionIds: [], userCount: 1 },
    { id: "admin", name: "Admin", description: "", isSystem: true, status: "active", permissionIds: [], userCount: 1 },
  ];
  assert.deepEqual(computeMemberPermissions([{ roleId: "guest" }], roles), []);
  assert(computeMemberPermissions([{ roleId: "admin" }], roles).includes("users:read"));
  assert(computeRolePermissions(roles[1]).includes("users:read"));
  assert.deepEqual(roles[1].permissionIds, []);
  assert.deepEqual(
    computeMemberPermissions(
      [{ roleId: "admin" }],
      roles.map((role) => ({ ...role, status: "disabled" })),
    ),
    [],
  );
});
