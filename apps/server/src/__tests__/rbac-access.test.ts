import assert from "node:assert/strict";
import { test } from "node:test";
import { Hono } from "hono";

import { ADMIN_PERMISSION_CATALOG, expandAdminPermissions } from "@aibuddy/common";
import type { User } from "@aibuddy/common";

import { canAccess, hasPermission } from "../../../../packages/app/src/lib/access";
import { adminEntry, adminPagePermissions } from "../../../../packages/app/src/lib/admin-access";
import type { RbacRepository, RbacRoleRow } from "../../../../packages/core/src/repositories/rbac-repository";
import { createRbacService } from "../../../../packages/core/src/services/rbac-service";
import { makeH } from "../../../../packages/http/src/h";
import type { AppEnv, AuthUser } from "../../../../packages/http/src/types";
import { assertAdminUserUpdateAllowed } from "../services/admin/admin-user-access";

const actor: AuthUser = {
  id: "u",
  email: "u@example.test",
  name: "Test",
  emailVerified: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};
function http(grants: string[] | undefined, signedIn = true) {
  const state = { grants: grants ?? [], calls: 0 };
  const h = makeH({
    authenticate: () => (signedIn ? actor : null),
    ...(grants === undefined ? {} : { getUserPermissions: async () => state.grants }),
  });
  const app = new Hono<AppEnv>();
  app.get(
    "/users",
    h({ auth: { permissions: ["users:read", "users:write"] } }, () => {
      state.calls++;
      return [];
    }),
  );
  app.patch(
    "/users",
    h({ auth: { permissions: ["users:write"] } }, () => {
      state.calls++;
      return null;
    }),
  );
  app.get(
    "/empty",
    h({ auth: { permissions: [] } }, () => null),
  );
  return { app, state };
}
test("read-only custom role can read but direct writes are denied", async () => {
  const { app, state } = http(["users:read"]);
  assert.equal((await app.request("/users")).status, 200);
  assert.equal((await app.request("/users", { method: "PATCH" })).status, 403);
  assert.equal(state.calls, 1);
});
test("revocation affects the next request without replacing the identity token", async () => {
  const { app, state } = http(["users:read"]);
  assert.equal((await app.request("/users")).status, 200);
  state.grants = [];
  assert.equal((await app.request("/users")).status, 403);
});
test("missing permission provider and empty requirements fail closed", async () => {
  assert.equal((await http(undefined).app.request("/users")).status, 403);
  assert.equal((await http(["*:*"]).app.request("/empty")).status, 403);
});
test("unauthenticated callers receive 401", async () => {
  assert.equal((await http(["*:*"], false).app.request("/users")).status, 401);
});
test("system admin and legacy group wildcard grants match consistently", async () => {
  for (const grants of [["*:*"], ["users:*"]]) {
    assert.equal((await http(grants).app.request("/users", { method: "PATCH" })).status, 200);
  }
});
test("profile edit cannot smuggle role, verification-plus-role, or billing changes", () => {
  const user = { permissions: ["users:write"], roles: ["support"] };
  assert.doesNotThrow(() => assertAdminUserUpdateAllowed(user, ["user"], { name: "Updated" }));
  for (const change of [{ roles: ["admin"] }, { isVerified: true, roles: ["support"] }, { tier: "ultra" }]) {
    assert.throws(() => assertAdminUserUpdateAllowed(user, ["user"], change), /Insufficient/);
  }
});
test("role manager may assign custom roles but cannot grant or remove system administrator", () => {
  const user = { permissions: ["rbac:manage"], roles: ["access_manager"] };
  assert.doesNotThrow(() => assertAdminUserUpdateAllowed(user, ["user"], { roles: ["user", "support"] }));
  assert.throws(() => assertAdminUserUpdateAllowed(user, ["user"], { roles: ["admin"] }), /system administrators/);
  assert.throws(() => assertAdminUserUpdateAllowed(user, ["admin"], { roles: ["user"] }), /system administrators/);
});
test("each supplied field requires its own permission", () => {
  const user = { permissions: ["rbac:manage"], roles: ["access_manager"] };
  assert.throws(
    () => assertAdminUserUpdateAllowed(user, ["user"], { roles: ["support"], name: "Updated" }),
    /Insufficient/,
  );
});

function setup(builtin = false, memberCount = 0) {
  const row: RbacRoleRow = {
    id: builtin ? "admin" : "role",
    name: builtin ? "Admin" : "Support",
    description: "",
    status: "active",
    isSystem: builtin,
    updatedAt: new Date("2026-10-14T00:00:00.000Z"),
  };
  const state = { writes: 0, saved: [] as string[] };
  const repo = {
    listRules: async () => [],
    listRoles: async () => [row],
    listRolePermissions: async () => [{ roleId: row.id, permissionId: "users:*" }],
    roleUserCounts: async () => ({ [row.id]: memberCount }),
    findRoleById: async (id: string) => (id === row.id ? row : null),
    createRole: async () => {
      state.writes++;
      return row;
    },
    transaction: async (work: (tx: RbacRepository) => Promise<unknown>) => work(repo),
    bumpVersion: async () => 1,
    writeAuditLog: async () => {},
    listPermissionsForRole: async () => state.saved,
    updateRole: async () => {},
    setRolePermissions: async (_id: string, ids: string[]) => {
      state.writes++;
      state.saved = ids;
    },
    deleteRole: async () => {
      state.writes++;
      return true;
    },
  } as unknown as RbacRepository;
  return { service: createRbacService(repo), state };
}
test("unknown grants fail before any write", async () => {
  const { service, state } = setup();
  await assert.rejects(service.updateRole("role", { permissionKeys: ["invented:manage"] }, "actor"), /Unknown/);
  await assert.rejects(
    service.createRole({ name: "new_role", displayName: "New", permissionKeys: ["users:*"] }, "actor"),
    /Unknown/,
  );
  assert.equal(state.writes, 0);
});
test("reserved identities and built-in grants cannot be changed", async () => {
  const { service, state } = setup(true);
  await assert.rejects(service.updateRole("admin", { permissionKeys: [] }, "actor"), /protected/);
  await assert.rejects(service.deleteRole("admin", "actor"), /cannot be deleted/);
  await assert.rejects(service.createRole({ name: "admin", displayName: "Fake" }, "actor"), /Reserved/);
  assert.equal(state.writes, 0);
});
test("roles with members cannot be deleted", async () => {
  const { service, state } = setup(false, 2);
  await assert.rejects(service.deleteRole("role", "actor"), /members/);
  assert.equal(state.writes, 0);
});
test("permission grants are returned as stored from the repository", async () => {
  const { service } = setup();
  const [role] = await service.listRoles();
  assert.deepEqual(role.permissionIds, ["users:*"]);
});
test("saving normalizes duplicates and replaces the permission set", async () => {
  const { service, state } = setup();
  await service.updateRole("role", { permissionKeys: ["users:read", "users:read"] }, "actor");
  assert.deepEqual(state.saved, ["users:read"]);
});
test("role saves reject incomplete dependencies without writes", async () => {
  const { service, state } = setup();
  await assert.rejects(
    service.updateRole("role", { permissionKeys: ["users:sessions:revoke"] }, "actor"),
    /Missing permission dependencies/,
  );
  await assert.rejects(
    service.createRole({ name: "new_role", displayName: "New", permissionKeys: ["users:roles:assign"] }, "actor"),
    /Missing permission dependencies/,
  );
  assert.equal(state.writes, 0);
  await service.updateRole("role", { permissionKeys: expandAdminPermissions(["users:sessions:revoke"]) }, "actor");
  assert.equal(state.writes, 1);
});
test("assignable role options exclude protected admin and omit grants", async () => {
  assert.deepEqual(await setup(true).service.listAssignableRoles(false), []);
  const options = await setup().service.listAssignableRoles(false);
  assert.deepEqual(Object.keys(options[0]).sort(), ["id", "isSystem", "name", "translations"]);
  assert(!("permissionIds" in options[0]));
});
test("system catalog is read-only and returned as a copy", async () => {
  const { service } = setup();
  await assert.rejects(service.deletePermission("users:read"), /maintained/);
  const first = await service.listPermissionGroups();
  first.splice(0);
  assert.equal((await service.listPermissionGroups()).length, ADMIN_PERMISSION_CATALOG.length);
});
test("built-in admin retains entry, menus and page access without session permission grants", () => {
  const user = {
    ...actor,
    roles: [{ id: "a", name: "admin", displayName: "Admin", level: 100 }],
    permissions: [],
  } as unknown as User;
  for (const permissions of [undefined, [], ["models:manage"]]) {
    user.permissions = permissions;
    assert.equal(adminEntry(user), "/admin/users");
    for (const group of ADMIN_PERMISSION_CATALOG) {
      assert.equal(canAccess(user, { permissions: adminPagePermissions(group.route) }), true);
      for (const permission of group.permissions) assert.equal(hasPermission(user, permission.key), true);
    }
  }
});
test("custom roles require explicit grants and anonymous users have no admin entry", () => {
  const user = {
    ...actor,
    roles: [{ id: "custom", name: "support", displayName: "Support", level: 100 }],
    permissions: [],
  } as unknown as User;
  assert.equal(adminEntry(null), null);
  assert.equal(adminEntry(user), null);
  assert.equal(hasPermission(user, "users:read"), false);
  user.permissions = ["models:manage"];
  assert.equal(adminEntry(user), "/admin/models");
  assert.deepEqual(adminPagePermissions("/admin/studio/example"), ["agents:manage"]);
  assert.deepEqual(adminPagePermissions("/admin/unknown"), []);
});
