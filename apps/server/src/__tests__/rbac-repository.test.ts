import assert from "node:assert/strict";
import { test } from "node:test";

import type { Database } from "@/db";

import { createAdminUserAccessRepository } from "../repositories/admin-user-access-repository";
import { createRbacRepository } from "../repositories/rbac-repository";

function setup(results: unknown[][]) {
  let writes = 0;
  const tx = {
    execute: async () => [],
    select() {
      const result = Promise.resolve(results.shift() ?? []);
      const chain = Object.assign(result, {
        from: () => chain,
        where: () => chain,
        for: () => chain,
        limit: () => chain,
        innerJoin: () => chain,
        leftJoin: () => chain,
      });
      return chain;
    },
    delete() {
      writes++;
      return { where: async () => [] };
    },
    update() {
      writes++;
      return { set: () => ({ where: async () => [] }) };
    },
    insert() {
      writes++;
      return { values: () => ({ onConflictDoUpdate: async () => [] }) };
    },
  };
  const db = {
    ...tx,
    transaction: async <T>(callback: (transaction: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as Database;
  return { db, writes: () => writes };
}
test("last system administrator removal is rejected before membership writes", async () => {
  const fake = setup([[{ id: "admin" }], [{ id: "u" }], [{ userId: "u" }]]);
  assert.equal(await createAdminUserAccessRepository(fake.db).update("u", { roles: [] }), "last_admin");
  assert.equal(fake.writes(), 0);
});
test("unknown role rejects the entire profile update", async () => {
  const fake = setup([[{ id: "admin" }], [{ id: "u" }], []]);
  assert.equal(
    await createAdminUserAccessRepository(fake.db).update("u", { name: "New", roles: ["missing"] }),
    "unknown_role",
  );
  assert.equal(fake.writes(), 0);
});
test("removing administrator access is allowed when another administrator remains", async () => {
  const fake = setup([[{ id: "admin" }], [{ id: "u" }], [{ userId: "u" }, { userId: "other" }]]);
  assert.equal(await createAdminUserAccessRepository(fake.db).update("u", { roles: [] }), "updated");
  assert.equal(fake.writes(), 3);
});
test("role deletion succeeds when the role has no active members", async () => {
  const fake = setup([[{ id: "role", isSystem: false }], []]);
  assert.equal(await createRbacRepository(fake.db).deleteRole("role"), true);
  assert.equal(fake.writes(), 3);
});
test("role deletion rechecks membership inside the locked transaction", async () => {
  const fake = setup([[{ id: "role", isSystem: false }], [{ userId: "concurrently_assigned" }]]);
  assert.equal(await createRbacRepository(fake.db).deleteRole("role"), false);
  assert.equal(fake.writes(), 0);
});
test("effective permissions deduplicates role permission ids across multiple roles", async () => {
  const fake = setup([
    [{ roleId: "support" }, { roleId: "ops" }],
    [{ permissionId: "users:read" }, { permissionId: "users:read" }, { permissionId: "tasks:manage" }],
  ]);
  assert.deepEqual(await createRbacRepository(fake.db).getEffectivePermissions("u"), ["users:read", "tasks:manage"]);
});
test("administrator role returns wildcard shortcut without querying permissions", async () => {
  const fake = setup([[{ roleId: "admin" }]]);
  assert.deepEqual(await createRbacRepository(fake.db).getEffectivePermissions("u"), ["*:*"]);
  assert.equal(fake.writes(), 0);
});
