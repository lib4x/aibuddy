import assert from "node:assert/strict";
import { test } from "node:test";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import type { Database } from "@/db";

import { createAdminActivityService } from "./admin-activity-service";

test("usage metadata includes actual status and sorts by last-message/creation with a stable tie-breaker", async () => {
  let options: { orderBy: SQL[]; limit: number; offset: number } | undefined;
  const db = {
    query: {
      user: { findFirst: async () => ({ id: "u1" }) },
      task: {
        findMany: async (value: typeof options) => {
          options = value;
          return [
            {
              id: "t1",
              title: "A task",
              isActive: false,
              awaitingUserInputAt: null,
              lastFinishReason: "failed",
              messageCount: 0,
              createdAt: new Date("2026-01-01"),
              lastMessageAt: null,
            },
          ];
        },
      },
    },
    select: () => ({ from: () => ({ where: async () => [{ count: 21, total: 21 }] }) }),
  };
  const result = await createAdminActivityService(db as unknown as Database).getUserActivitySummary("u1", {
    page: 2,
    pageSize: 10,
  });
  assert.equal(result.tasks.items[0].status, "failed");
  assert.equal(result.tasks.items[0].lastMessageAt, null);
  assert.equal(result.tasks.total, 21);
  assert.ok(options);
  assert.equal(options.limit, 10);
  assert.equal(options.offset, 10);
  const dialect = new PgDialect();
  assert.match(
    dialect.sqlToQuery(options.orderBy[0]).sql,
    /coalesce\("task"\."last_message_at", "task"\."created_at"\) desc/,
  );
  assert.match(dialect.sqlToQuery(options.orderBy[1]).sql, /"task"\."id" desc/);
});
