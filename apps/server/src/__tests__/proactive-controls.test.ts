import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import { proactiveEvaluationInputSchema } from "@aibuddy/common";
import { buildNudgeAssessmentInput, createProactiveControlService } from "@aibuddy/core";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createChatRepository } from "../repositories/chat-repository";
import { createNudgeContextRepository } from "../repositories/nudge-context-repository";
import { createProactiveControlRepository } from "../repositories/proactive-control-repository";
import { createProactiveEvaluationRepository } from "../repositories/proactive-evaluation-repository";
import { createNudgeObservationService } from "../services/proactive/nudge-observation-service";

test("proactive human controls and ownership", async (t) => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries)
      await pg.exec(readFileSync(new URL("../../drizzle/" + entry.tag + ".sql", import.meta.url), "utf8"));
    const db = drizzle(pg, { schema }) as unknown as Database;
    const repo = createProactiveControlRepository(db);
    const service = createProactiveControlService(repo);
    const owner = randomUUID(),
      peer = randomUUID(),
      outsider = randomUUID();
    await db
      .insert(schema.user)
      .values([owner, peer, outsider].map((id) => ({ id, name: id, email: id + "@controls.test" })));
    const [conv] = await db.insert(schema.chatConversation).values({ type: "channel", createdBy: owner }).returning();
    await db
      .insert(schema.chatMember)
      .values([owner, peer].map((userId) => ({ conversationId: conv.id, memberType: "user", userId })));
    const [ownTask] = await db.insert(schema.task).values({ userId: owner }).returning();
    const [otherTask] = await db.insert(schema.task).values({ userId: outsider }).returning();
    const command = {
      conversationId: conv.id,
      requirement: "wait" as const,
      reason: "Wait for human review",
      requestId: randomUUID(),
    };
    let holdId = "";
    await t.test("authenticated membership, idempotency and issuer-only release", async () => {
      await assert.rejects(service.releaseHold(owner, "invalid-id", "Invalid input"));
      await assert.rejects(service.addHold(outsider, command));
      await assert.rejects(service.loadSnapshot(outsider, conv.id));
      const hold = await service.addHold(owner, command);
      holdId = hold.id;
      assert.equal((await service.addHold(owner, command)).id, hold.id);
      await assert.rejects(service.addHold(owner, { ...command, reason: "changed" }));
      await assert.rejects(service.releaseHold(peer, hold.id, "Cannot override another human"));
      assert.equal((await service.loadSnapshot(peer, conv.id)).holds.length, 1);
      await service.releaseHold(owner, hold.id, "Review complete");
      await service.releaseHold(owner, hold.id, "Retry must not rewrite audit");
      const [saved] = await db.select().from(schema.proactiveHold).where(eq(schema.proactiveHold.id, hold.id));
      assert.equal(saved.releaseReason, "Review complete");
      assert.equal(saved.releasedBy, owner);
      assert.ok((await service.addHold(owner, command)).releasedAt);
      assert.equal((await service.loadSnapshot(owner, conv.id)).holds.length, 0);
    });
    await t.test("ownership is explicit, current and never implies routing permission", async () => {
      await assert.rejects(service.registerOwnership(owner, conv.id, otherTask.id));
      await assert.rejects(service.registerOwnership(outsider, conv.id, otherTask.id));
      await service.registerOwnership(owner, conv.id, ownTask.id);
      await service.registerOwnership(owner, conv.id, ownTask.id);
      const [activeTeam] = await db
        .insert(schema.team)
        .values({ taskId: conv.id, name: "Conversation team" })
        .returning();
      let snap = await service.loadSnapshot(owner, conv.id);
      assert.equal(snap.ownership.filter((item) => item.id === ownTask.id).length, 1);
      assert.ok(
        snap.ownership.some((item) => item.id === activeTeam.id && item.kind === "team" && item.status === "active"),
      );
      assert.ok(snap.ownership.every((item) => !item.subscribed && !item.acceptsInput));
      assert.equal(snap.coverage.ownership, "partial");
      await db
        .update(schema.task)
        .set({ isActive: false, lastFinishReason: "completed" })
        .where(eq(schema.task.id, ownTask.id));
      snap = await service.loadSnapshot(owner, conv.id);
      assert.ok(!snap.ownership.some((item) => item.id === ownTask.id));
      await service.removeOwnership(owner, conv.id, ownTask.id);
      assert.ok(!(await service.loadSnapshot(owner, conv.id)).ownership.some((item) => item.id === ownTask.id));
    });
    await t.test("Clear does not lift holds, snapshots carry verified evidence and freeze it", async () => {
      const hold = await service.addHold(peer, { ...command, requestId: randomUUID(), requirement: "stop" });
      await createChatRepository(db).clearMessages(conv.id);
      const controls = await repo.loadSnapshot(conv.id);
      assert.equal(controls.holds[0].id, hold.id);
      const conversation = await createChatRepository(db).findConversationById(conv.id);
      assert.ok(conversation);
      const context = { conversation, messages: [], instructions: "untrusted", modelId: "test" };
      const occurrenceId = randomUUID();
      const observer = createNudgeObservationService({
        repo: createProactiveEvaluationRepository(db),
        context: createNudgeContextRepository(db),
      });
      await observer.enqueue(occurrenceId, context);
      const [evaluation] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.occurrenceId, occurrenceId));
      assert.ok(proactiveEvaluationInputSchema.safeParse(evaluation.input).success);
      assert.equal(evaluation.input.activeHolds[0].id, hold.id);
      assert.equal(
        evaluation.input.evidence.find((item) => item.id === evaluation.input.activeHolds[0].evidenceId)?.trust,
        "verified_human",
      );
      await service.releaseHold(peer, hold.id, "Explicit resume");
      await observer.enqueue(occurrenceId, context);
      const [same] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.id, evaluation.id));
      assert.equal(same.input.activeHolds.length, 1);
      assert.equal((await repo.loadSnapshot(conv.id)).holds.length, 0);
      assert.notEqual(hold.id, holdId);
    });
    await t.test("human coverage review is owner-only, state-bound, expiring and never lifts holds", async () => {
      const initial = await repo.loadSnapshot(conv.id);
      const review = {
        conversationId: conv.id,
        expectedStateKey: initial.stateKey,
        confirmation: "historical_holds_and_ownership_reconciled" as const,
        note: "Historical instructions recorded and relevant tasks linked",
      };
      await assert.rejects(service.reviewCoverage(peer, review));
      await service.reviewCoverage(owner, review);
      const checked = await repo.loadSnapshot(conv.id);
      assert.deepEqual(checked.coverage, { holds: "complete", ownership: "complete" });
      assert.equal(checked.stateKey, initial.stateKey);
      assert.ok(checked.review);
      await service.registerOwnership(owner, conv.id, ownTask.id);
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.ownership, "partial");
      const linked = await repo.loadSnapshot(conv.id);
      await service.reviewCoverage(owner, { ...review, expectedStateKey: linked.stateKey });
      await db
        .update(schema.task)
        .set({ isActive: true, lastFinishReason: null })
        .where(eq(schema.task.id, ownTask.id));
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.ownership, "complete");
      const hold = await service.addHold(peer, { ...command, requestId: randomUUID(), requirement: "wait" });
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.holds, "partial");
      await assert.rejects(service.reviewCoverage(owner, review));
      const withHold = await repo.loadSnapshot(conv.id);
      await service.reviewCoverage(owner, { ...review, expectedStateKey: withHold.stateKey });
      assert.equal((await repo.loadSnapshot(conv.id)).holds[0].id, hold.id);
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.holds, "complete");
      await service.releaseHold(peer, hold.id, "Review completed");
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.holds, "partial");
      const released = await repo.loadSnapshot(conv.id);
      await service.reviewCoverage(owner, { ...review, expectedStateKey: released.stateKey });
      await db.update(schema.proactiveCoverageReview).set({ expiresAt: new Date(0) });
      assert.equal((await repo.loadSnapshot(conv.id)).review, null);
      await service.reviewCoverage(owner, { ...review, expectedStateKey: released.stateKey });
      await createChatRepository(db).sendMessage(conv.id, owner, "New information after the review");
      assert.equal((await repo.loadSnapshot(conv.id)).coverage.ownership, "partial");
    });

    await t.test("terminal history does not exhaust active ownership or invalidate reviewed coverage", async () => {
      const [scope] = await db
        .insert(schema.chatConversation)
        .values({ type: "channel", createdBy: owner })
        .returning();
      await db.insert(schema.chatMember).values({ conversationId: scope.id, memberType: "user", userId: owner });
      const tasks = await db
        .insert(schema.task)
        .values(Array.from({ length: 24 }, () => ({ userId: owner, isActive: false, lastFinishReason: "completed" })))
        .returning();
      await db
        .insert(schema.proactiveTaskOwnership)
        .values(tasks.map((item) => ({ conversationId: scope.id, taskId: item.id, registeredBy: owner })));
      const snapshot = await repo.loadSnapshot(scope.id);
      assert.equal(snapshot.truncated, false);
      assert.equal(snapshot.ownership.length, 0);
      await service.reviewCoverage(owner, {
        conversationId: scope.id,
        expectedStateKey: snapshot.stateKey,
        confirmation: "historical_holds_and_ownership_reconciled",
        note: "Historical tasks are completed",
      });
      const reviewed = await repo.loadSnapshot(scope.id);
      const agentId = randomUUID();
      const message = await createChatRepository(db).createAgentMessage(scope.id, agentId);
      await createChatRepository(db).finalizeAgentMessage(
        message.id,
        scope.id,
        agentId,
        [{ type: "text", text: "Agent response" }],
        "completed",
      );
      const after = await repo.loadSnapshot(scope.id);
      assert.equal(after.coverageKey, reviewed.coverageKey);
      assert.notEqual(after.stateKey, reviewed.stateKey);
      assert.equal(after.coverage.holds, "complete");
      await createChatRepository(db).sendMessage(scope.id, owner, "New free-text human instruction");
      assert.equal((await repo.loadSnapshot(scope.id)).coverage.holds, "partial");
    });

    await t.test("context pipeline captures actual history atomically and stops superseded events", async () => {
      const [scope] = await db
        .insert(schema.chatConversation)
        .values({ type: "channel", createdBy: owner })
        .returning();
      await db.insert(schema.chatMember).values({ conversationId: scope.id, memberType: "user", userId: owner });
      const old = await createChatRepository(db).findConversationById(scope.id);
      assert.ok(old);
      const message = await createChatRepository(db).sendMessage(scope.id, owner, "Persisted authoritative history");
      const observer = createNudgeObservationService({
        repo: createProactiveEvaluationRepository(db),
        context: createNudgeContextRepository(db),
      });
      const staleId = randomUUID();
      assert.equal(
        await observer.enqueue(staleId, { conversation: old, messages: [], modelId: "test", instructions: "" }),
        "superseded",
      );
      assert.equal(
        (await db.select().from(schema.proactiveEvaluation).where(eq(schema.proactiveEvaluation.occurrenceId, staleId)))
          .length,
        0,
      );
      const current = await createChatRepository(db).findConversationById(scope.id);
      assert.ok(current);
      const id = randomUUID();
      assert.equal(
        await observer.enqueue(id, { conversation: current, messages: [], modelId: "test", instructions: "" }),
        "enqueued",
      );
      const [evaluation] = await db
        .select()
        .from(schema.proactiveEvaluation)
        .where(eq(schema.proactiveEvaluation.occurrenceId, id));
      assert.ok(
        evaluation.input.evidence.some(
          (item) =>
            item.source === "chat_message:" + message.id && item.fact.includes("Persisted authoritative history"),
        ),
      );
    });

    await t.test("truncation never becomes complete coverage and evidence stays within schema bounds", async () => {
      for (let i = 0; i < 18; i++) await service.addHold(owner, { ...command, requestId: randomUUID() });
      const controls = await repo.loadSnapshot(conv.id);
      assert.equal(controls.holds.length, 16);
      await assert.rejects(
        service.reviewCoverage(owner, {
          conversationId: conv.id,
          expectedStateKey: controls.stateKey,
          confirmation: "historical_holds_and_ownership_reconciled",
          note: "Cannot review a truncated view",
        }),
      );
      assert.equal(controls.coverage.holds, "partial");
      assert.ok(controls.evidenceGaps.some((gap) => gap.includes("truncated")));
      const conversation = await createChatRepository(db).findConversationById(conv.id);
      assert.ok(conversation);
      const input = buildNudgeAssessmentInput({
        occurrenceId: randomUUID(),
        context: { conversation, messages: [], instructions: "", modelId: "test" },
        ownership: [],
        capturedAt: Date.now(),
        controls,
      });
      assert.ok(proactiveEvaluationInputSchema.safeParse(input).success);
    });
    await t.test("membership removal prevents release without deleting the stop", async () => {
      const active = (await repo.loadSnapshot(conv.id)).holds[0];
      await db.delete(schema.chatMember).where(eq(schema.chatMember.userId, owner));
      await assert.rejects(service.releaseHold(owner, active.id, "No longer a member"));
      assert.ok((await repo.loadSnapshot(conv.id)).holds.some((hold) => hold.id === active.id));
    });
  } finally {
    await pg.close();
  }
});
