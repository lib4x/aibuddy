import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Database } from "../db";
import { computeAdminDayWindow } from "../lib/admin-day-window";
import { createAdminTaskUsageRepository } from "../repositories/admin-task-usage-repository";
import { createAdminTaskUsageService } from "../services/admin/admin-task-usage-service";

test("usage aggregates by recorded UTC date and model, deduplicates tasks and excludes window boundaries", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create table task_token_usage (
      task_id uuid not null, model varchar(255), total_tokens integer,
      input_tokens integer, output_tokens integer, created_at timestamptz not null
    );
    insert into task_token_usage values
      ('00000000-0000-0000-0000-000000000001','model-a',30,20,10,'2026-10-29T23:59:59Z'),
      ('00000000-0000-0000-0000-000000000001','model-a',100,80,20,'2026-10-30T00:00:00Z'),
      ('00000000-0000-0000-0000-000000000001','model-a',50,40,10,'2026-10-30T08:00:00+08:00'),
      ('00000000-0000-0000-0000-000000000002','model-a',25,20,5,'2026-10-30T12:00:00Z'),
      ('00000000-0000-0000-0000-000000000002',null,10,null,10,'2026-10-30T12:00:00Z'),
      ('00000000-0000-0000-0000-000000000002',' ',5,5,null,'2026-10-30T12:00:00Z'),
      ('00000000-0000-0000-0000-000000000002','model-b',900,800,100,'2026-10-31T00:00:00Z');`);
    const repo = createAdminTaskUsageRepository(drizzle(pg) as unknown as Database);
    const since = new Date("2026-10-30T00:00:00Z");
    const until = new Date("2026-10-31T00:00:00Z");
    assert.deepEqual(await repo.getDailyUsage(since, until), [
      { day: "2026-10-30", inputTokens: 145, outputTokens: 45, totalTokens: 190 },
    ]);
    assert.deepEqual(await repo.getModelUsage(since, until), [
      { model: "model-a", totalTokens: 175, taskCount: 2 },
      { model: null, totalTokens: 15, taskCount: 1 },
    ]);
    assert.deepEqual(await repo.getDailyUsage(until, new Date("2026-11-01T00:00:00Z")), [
      { day: "2026-10-31", inputTokens: 800, outputTokens: 100, totalTokens: 900 },
    ]);
  } finally {
    await pg.close();
  }
});

test("usage overview zero-fills missing UTC dates and includes today's usage", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const { since, until } = computeAdminDayWindow(7);
  const service = createAdminTaskUsageService({
    async getDailyUsage(start, end) {
      assert.equal(start.toISOString(), since.toISOString());
      assert.equal(end.toISOString(), until.toISOString());
      return [{ day: today, inputTokens: 80, outputTokens: 20, totalTokens: 100 }];
    },
    async getModelUsage() {
      return [{ model: "model-a", totalTokens: 100, taskCount: 1 }];
    },
  });
  const result = await service.getOverview(7);
  assert.equal(result.byDay.length, 7);
  assert.equal(result.byDay[6].day, today);
  assert.equal(result.byDay[6].totalTokens, 100);
  assert.equal(result.byDay[0].totalTokens, 0);
  assert.equal(result.byModel[0].totalTokens, 100);
});
