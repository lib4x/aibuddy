import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import ts from "typescript";

import {
  ADMIN_ACTION_BINDINGS,
  ADMIN_API_BINDINGS,
  ADMIN_PAGE_BINDINGS,
  ADMIN_PERMISSION_CATALOG,
  ADMIN_PERMISSION_DEPENDENCIES,
  ADMIN_RESOURCE_BINDINGS,
  adminPagePermissions,
  expandAdminPermissions,
  removeAdminPermissions,
  roleUpdateSchema,
} from "@aibuddy/common";
import type { User } from "@aibuddy/common";
import type { AgentService } from "@aibuddy/core";

import { canAccess, hasPermission } from "../../../../packages/app/src/lib/access";
import { makeH } from "../../../../packages/http/src/h";
import { createAgentsRoute } from "../../../../packages/http/src/routes/agents";
import type { AppEnv, AuthUser } from "../../../../packages/http/src/types";

const known = ADMIN_PERMISSION_CATALOG.flatMap((g) => g.permissions.map((p) => p.key));
test("catalog bindings and dependency graph reference known capabilities and contain no cycles", () => {
  assert.equal(new Set(known).size, known.length);
  const visit = (key: string, parents: string[]) => {
    assert(known.includes(key), `Unknown permission ${key}`);
    assert(!parents.includes(key), `Dependency cycle ${[...parents, key].join(" -> ")}`);
    for (const dep of ADMIN_PERMISSION_DEPENDENCIES[key] ?? []) visit(dep, [...parents, key]);
  };
  Object.keys(ADMIN_PERMISSION_DEPENDENCIES).forEach((key) => visit(key, []));
  for (const [id, api] of Object.entries(ADMIN_API_BINDINGS)) {
    assert.equal(id, `${api.method} ${api.path}`);
    assert(api.permissions.length || "roles" in api, `Unprotected API ${id}`);
    api.permissions.forEach((key) => assert(known.includes(key), `${id}: ${key}`));
  }
  for (const [id, action] of Object.entries(ADMIN_ACTION_BINDINGS)) {
    assert(known.includes(action.permission), id);
    assert(ADMIN_PAGE_BINDINGS[action.page], id);
    const expanded = expandAdminPermissions([action.permission]);
    assert(
      ADMIN_PAGE_BINDINGS[action.page].permissions.some((key) => expanded.includes(key)),
      `Action cannot enter page: ${id}`,
    );
  }
  for (const rule of Object.values(ADMIN_PAGE_BINDINGS)) rule.permissions.forEach((key) => assert(known.includes(key)));
});

test("actual admin routes and guards consume the same registered API binding", () => {
  const source = readFileSync(fileURLToPath(new URL("../routes/admin.ts", import.meta.url)), "utf8");
  const tree = ts.createSourceFile("admin.ts", source, ts.ScriptTarget.Latest, true);
  const registered = new Set<string>();
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(tree) === "app" &&
      ["get", "post", "patch", "delete", "put"].includes(node.expression.name.text)
    ) {
      const path = node.arguments[0].getText(tree);
      const id = path.match(/ADMIN_API_BINDINGS\["([^"]+)"\]\.path/)?.[1];
      assert(id, `Declare an API binding for ${path}`);
      assert(id in ADMIN_API_BINDINGS);
      assert.equal(id.split(" ")[0], node.expression.name.text.toUpperCase());
      const guard = node.arguments
        .slice(1)
        .map((n) => n.getText(tree))
        .join(" ");
      assert(
        guard.includes(`ADMIN_API_BINDINGS["${id}"].permissions`) ||
          guard.includes(`ADMIN_API_BINDINGS["${id}"].roles`),
        `Mismatched guard for ${id}`,
      );
      registered.add(id);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  for (const id of Object.keys(ADMIN_API_BINDINGS))
    if (id !== "GET /monitoring") assert(registered.has(id), `Unregistered API ${id}`);
});

test("all registered admin pages and sidebar entries have explicit access rules", () => {
  for (const path of [
    "../../../../packages/web-admin/src/admin-module.tsx",
    "../../../../packages/web-admin/src/layouts/admin-sidebar.tsx",
  ]) {
    const source = readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
    const routes = [...source.matchAll(/(?:path|href): "(\/admin[^" ]*)"/g)].map((m) => m[1]);
    assert(routes.length);
    routes.forEach((route) => assert(adminPagePermissions(route).length, route));
  }
  assert.deepEqual(adminPagePermissions("/admin/users-not-a-page"), []);
  assert.deepEqual(adminPagePermissions("/admin/users/u/unknown"), []);
});

test("cross-group prerequisites add transitively and removal cascades only to dependents", () => {
  assert(
    !expandAdminPermissions(["users:*"]).includes("users:roles:assign"),
    "Old group wildcards must not acquire new role-assignment powers",
  );
  assert.deepEqual(
    new Set(expandAdminPermissions(["users:roles:assign"])),
    new Set(["users:roles:assign", "users:read", "rbac:options:read"]),
  );
  const keys = expandAdminPermissions(["users:sessions:revoke", "users:update", "tasks:read"]);
  const next = removeAdminPermissions(keys, ["users:sessions:read"]);
  assert(!next.includes("users:sessions:revoke"));
  assert(next.includes("users:update"));
  assert(next.includes("users:read"));
  assert(next.includes("tasks:read"));
  assert.deepEqual(removeAdminPermissions(keys, ["users:read"]), ["tasks:read"]);
  assert(roleUpdateSchema.safeParse({ permissionKeys: keys }).success);
  assert(!roleUpdateSchema.safeParse({ permissionKeys: ["users:*"] }).success);
});

test("admin retains every registered page and action even with empty legacy session grants", () => {
  const user = { roles: [{ name: "admin" }], permissions: [] } as unknown as User;
  for (const [path, rule] of Object.entries(ADMIN_PAGE_BINDINGS)) assert(canAccess(user, rule), path);
  for (const action of Object.values(ADMIN_ACTION_BINDINGS)) assert(hasPermission(user, action.permission));
});

test("assignment options do not confer RBAC configuration or session data access", async () => {
  const actor = { id: "u" } as AuthUser;
  let grants = expandAdminPermissions(["users:roles:assign"]);
  const h = makeH({ authenticate: () => actor, getUserPermissions: async () => grants });
  const app = new Hono<AppEnv>();
  for (const id of ["GET /rbac/assignable-roles", "GET /rbac/roles", "GET /users/:id/sessions"] as const) {
    const binding = ADMIN_API_BINDINGS[id];
    app.get(
      binding.path,
      h({ auth: { permissions: binding.permissions } }, () => ({ ok: true })),
    );
  }
  assert.equal((await app.request("/rbac/assignable-roles")).status, 200);
  assert.equal((await app.request("/rbac/roles")).status, 403);
  assert.equal((await app.request("/users/u/sessions")).status, 403);
  grants = [];
  assert.equal((await app.request("/rbac/assignable-roles")).status, 403);
});

test("task abort and evaluation are independently authorized", async () => {
  const h = makeH({
    authenticate: () => ({ id: "u" }) as AuthUser,
    getUserPermissions: async () => expandAdminPermissions(["tasks:abort"]),
  });
  const app = new Hono<AppEnv>();
  for (const id of ["POST /tasks/:id/force-abort", "POST /tasks/:id/judge"] as const) {
    const binding = ADMIN_API_BINDINGS[id];
    app.post(
      binding.path,
      h({ auth: { permissions: binding.permissions } }, () => null),
    );
  }
  assert.equal((await app.request("/tasks/t/force-abort", { method: "POST" })).status, 200);
  assert.equal((await app.request("/tasks/t/judge", { method: "POST" })).status, 403);
});

test("each capability has a real binding or a declared compatibility expansion", () => {
  const bound = new Set([
    ...Object.values(ADMIN_API_BINDINGS).flatMap((rule) => rule.permissions),
    ...Object.values(ADMIN_PAGE_BINDINGS).flatMap((rule) => rule.permissions),
    ...Object.values(ADMIN_ACTION_BINDINGS).map((rule) => rule.permission),
  ]);
  for (const key of known)
    assert(bound.has(key) || ADMIN_PERMISSION_DEPENDENCIES[key]?.length, `Unbound capability ${key}`);
});

test("shared system grants preserve the personal resource ownership boundary", async () => {
  const checks: boolean[] = [];
  const service = {
    get: async (id: string) => ({ ownerId: id === "system" ? null : "another-user" }),
    remove: async (_user: string, canManage: boolean) => {
      checks.push(canManage);
      return null;
    },
  } as unknown as AgentService;
  const app = createAgentsRoute({
    h: makeH({ authenticate: () => ({ id: "u" }) as AuthUser }),
    service,
    getUserRoles: async () => ["editor"],
    getUserPermissions: async () => [ADMIN_RESOURCE_BINDINGS.agents.permission],
  });
  await app.request("/system", { method: "DELETE" });
  await app.request("/personal", { method: "DELETE" });
  assert.deepEqual(checks, [true, false]);
  const mount = readFileSync(
    fileURLToPath(new URL("../../../../packages/http/src/create-app.ts", import.meta.url)),
    "utf8",
  );
  for (const [id, rule] of Object.entries(ADMIN_RESOURCE_BINDINGS)) {
    assert(known.includes(rule.permission));
    assert(mount.includes(`ADMIN_RESOURCE_BINDINGS.${id}.path`));
  }
});
