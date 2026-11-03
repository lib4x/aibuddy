import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createAdminTaskService } from "../services/admin/admin-task-service";

test("execution transcript works without snapshots and remains raw when compression is inspected", async () => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const { tag } of journal.entries)
      await pg.exec(readFileSync(new URL(`../../drizzle/${tag}.sql`, import.meta.url), "utf8"));
    const db = drizzle(pg, { schema }) as unknown as Database;
    await db.insert(schema.user).values({ id: "owner", email: "execution@test.local", name: "Owner" });
    const [task] = await db.insert(schema.task).values({ userId: "owner", isActive: false }).returning();
    await db.insert(schema.taskMessage).values([
      {
        taskId: task.id,
        role: "user",
        sequenceNumber: 1,
        parts: [{ type: "text", text: "Original user requirement" }],
      },
      {
        taskId: task.id,
        role: "assistant",
        sequenceNumber: 2,
        parts: [{ type: "text", text: "Original assistant response with details" }],
      },
    ]);
    const service = createAdminTaskService(db);
    const before = await service.getTaskContext(task.id);
    assert.equal(before.supported, false);
    assert.equal(before.inspection, null);
    assert(before.transcript?.parts.some((p) => p.rawText.includes("Original user requirement")));
    const reply = before.transcript!.parts.find((p) => p.role === "assistant" && p.type === "text")!;
    assert(reply);
    await db.insert(schema.taskCompactionSnapshot).values({
      sourceType: "task",
      sourceId: task.id,
      key: reply.key,
      entry: {
        kind: "part",
        method: "trim",
        part: { type: "text", text: "Short response" },
        rawTokens: reply.rawTokens,
        reducedTokens: 2,
      },
    });
    const after = await service.getTaskContext(task.id);
    assert.equal(after.supported, true);
    assert.deepEqual(
      after.transcript,
      before.transcript,
      "compression must not replace the visible original conversation",
    );
    assert(after.inspection?.parts.some((p) => p.state === "trimmed"));
    await assert.rejects(service.getTaskContext("00000000-0000-0000-0000-000000000000"), /not found/);
    const [empty] = await db.insert(schema.task).values({ userId: "owner", isActive: false }).returning();
    assert.equal((await service.getTaskContext(empty.id)).transcript?.parts.length, 0);
  } finally {
    await pg.close();
  }
});
