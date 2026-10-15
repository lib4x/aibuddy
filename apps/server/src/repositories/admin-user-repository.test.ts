import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";

import { adminUsersQuerySchema } from "@aibuddy/common";

import type { Database } from "@/db";
import * as schema from "@/db/schemas";

import { createAdminUserRepository } from "./admin-user-repository";

function setup(total: number) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(
    async (sql, params) => {
      queries.push({ sql, params });
      return { rows: sql.startsWith("select count(*)::int") ? [[total]] : [] };
    },
    { schema },
  );
  return { queries, repo: createAdminUserRepository(db as unknown as Database) };
}
test("pages beyond 100 and reports server total with stable ordering", async () => {
  const { queries, repo } = setup(125);
  const result = await repo.listUsers(adminUsersQuerySchema.parse({ page: 6, pageSize: 20 }));
  assert.equal(result.total, 125);
  assert.equal(result.page, 6);
  assert.equal(result.pageSize, 20);
  assert.match(queries[0].sql, /limit \$\d+ offset \$\d+/);
  assert.deepEqual(queries[0].params.slice(-2), [20, 100]);
  assert.match(queries[0].sql, /order by "user"\."created_at" desc, "user"\."id" asc/);
});
test("search and role constrain both rows and total before pagination", async () => {
  const { queries, repo } = setup(0);
  const result = await repo.listUsers(
    adminUsersQuerySchema.parse({ search: "alice", role: "admin", sortBy: "email", sortOrder: "asc" }),
  );
  assert.equal(result.total, 0);
  assert.equal(queries.length, 2);
  for (const query of queries) {
    assert.match(query.sql, /ilike/);
    assert.match(query.sql, /inner join "role"/);
    assert.ok(query.params.includes("admin"));
    assert.equal(query.params.filter((value) => value === "%alice%").length, 3);
  }
  assert.match(queries[0].sql, /order by "user"\."email" asc, "user"\."id" asc/);
});
test("validates page boundaries and supported filters", () => {
  for (const query of [{ page: 0 }, { pageSize: 101 }, { role: "unknown" }, { sortBy: "taskCount" }]) {
    assert.equal(adminUsersQuerySchema.safeParse(query).success, false);
  }
  assert.equal(adminUsersQuerySchema.parse({}).pageSize, 20);
});
