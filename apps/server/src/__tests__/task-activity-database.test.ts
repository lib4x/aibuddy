import "dotenv/config";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";

import { db, type Database } from "../db";
import { task, taskExecution, taskMessage, taskRating, user } from "../db/schemas";
import { createTaskActivityRepository } from "../repositories/task-activity-repository";

// Opt-in local integration check. Every fixture and write is rolled back.
test(
  "task rating and execution repository integrates with PostgreSQL",
  { skip: process.env.TASK_ACTIVITY_DB_TEST !== "true" },
  async () => {
    const target = new URL(process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/aibuddy");
    assert.ok(["localhost", "127.0.0.1", "::1"].includes(target.hostname));
    const rollback = new Error("rollback test fixtures");
    try {
      await assert.rejects(
        db.transaction(async (tx) => {
          const userId = randomUUID();
          const taskId = randomUUID();
          const messageId = randomUUID();
          await tx.insert(user).values({ id: userId, name: "Task overview test", email: userId + "@example.invalid" });
          await tx.insert(task).values({ id: taskId, userId, title: "Isolated test", isActive: true });
          const repo = createTaskActivityRepository(tx as unknown as Database);
          const input = {
            messageId: null,
            executionId: null,
            score: 3,
            reasons: [],
            comment: "",
            allowTaskDataUsage: false,
          };
          assert.equal(await repo.saveRating(taskId, userId, input), true);
          assert.equal((await repo.get(taskId, userId)).rating?.score, 3);
          assert.equal(await repo.saveRating(taskId, "other-user", input), false);
          await repo.clearRating(taskId, "other-user");
          assert.equal((await repo.get(taskId, userId)).rating?.score, 3);
          await repo.saveRating(taskId, userId, { ...input, score: 5, allowTaskDataUsage: true });
          const ratings = await tx.select().from(taskRating).where(eq(taskRating.taskId, taskId));
          assert.equal(ratings.length, 1);
          assert.equal(ratings[0].allowTaskDataUsage, true);
          await tx.insert(taskMessage).values({
            id: messageId,
            taskId,
            role: "assistant",
            parts: [{ type: "text", text: "Result" }],
            sequenceNumber: 1,
            metadata: { finishReason: "stop", completedAt: Date.now() },
          });
          assert.equal(await repo.saveRating(taskId, userId, { ...input, messageId: randomUUID() }), false);
          // A task-level rating without loaded overview data attaches to the actual current result.
          await repo.saveRating(taskId, userId, input);
          assert.equal((await repo.get(taskId, userId)).rating?.messageId, messageId);
          const first = await repo.start(taskId, messageId);
          await tx
            .update(taskExecution)
            .set({ startedAt: new Date(1000) })
            .where(eq(taskExecution.id, first));
          await repo.heartbeat(first);
          assert.equal(await repo.hasFreshExecution(taskId, new Date(Date.now() - 60_000)), true);
          await tx.update(task).set({ awaitingUserInputAt: new Date() }).where(eq(task.id, taskId));
          await repo.finish(first, new Date());
          assert.equal(
            (await repo.get(taskId, userId)).intervals.find((row) => row.id === first)?.endReason,
            "waiting",
          );
          await tx.update(task).set({ awaitingUserInputAt: null }).where(eq(task.id, taskId));
          const abandoned = await repo.start(taskId, messageId);
          await tx
            .update(taskExecution)
            .set({ startedAt: new Date(2000) })
            .where(eq(taskExecution.id, abandoned));
          const final = await repo.start(taskId, messageId);
          await tx
            .update(taskExecution)
            .set({ startedAt: new Date(3000) })
            .where(eq(taskExecution.id, final));
          const interrupted = (await repo.get(taskId, userId)).intervals.find((row) => row.id === abandoned);
          assert.equal(interrupted?.endReason, "interrupted");
          assert.equal(interrupted?.endedAt?.getTime(), interrupted?.heartbeatAt.getTime());
          await tx.update(task).set({ isActive: false, lastFinishReason: "completed" }).where(eq(task.id, taskId));
          await repo.finish(final, new Date());
          assert.equal(await repo.saveRating(taskId, userId, { ...input, executionId: final, messageId }), true);
          await repo.clearRating(taskId, userId);
          assert.equal((await repo.get(taskId, userId)).rating, null);
          await repo.saveRating(taskId, userId, { ...input, executionId: final, messageId });
          await tx.delete(task).where(eq(task.id, taskId));
          assert.equal((await tx.select().from(taskRating).where(eq(taskRating.taskId, taskId))).length, 0);
          throw rollback;
        }),
        (error) => error === rollback,
      );
    } finally {
      await db.$client.end();
    }
  },
);
