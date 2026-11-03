import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import { CHAT_ACTIVITY_EVENT, CHAT_NUDGE_TRIGGER, type TriggerEvent } from "@aibuddy/common";
import { createEventTriggerService } from "@aibuddy/trigger";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createChatRepository } from "../repositories/chat-repository";
import { createNudgeTriggerRepository } from "../repositories/nudge-trigger-repository";
import { createTriggerRepository, insertTriggerEvent } from "../repositories/trigger-repository";
import { createNudgeTriggerHandler } from "../services/nudge-trigger-handler";

test("durable event triggers: migrations, atomic publishing, dedupe, leases and fenced actions", async (t) => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries) {
      await pg.exec(readFileSync(new URL(`../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
    }
    const db = drizzle(pg, { schema }) as unknown as Database;
    const repo = createTriggerRepository(db);
    const chat = createChatRepository(db);
    const publication = createNudgeTriggerRepository(db);
    const owner = randomUUID();
    const nudge = randomUUID();
    await db.insert(schema.user).values({ id: owner, name: "Owner", email: "owner@trigger.test" });
    await db.insert(schema.agent).values({ id: nudge, slug: "nudge-test", name: "Nudge", modelId: "test" });
    const [conv] = await db
      .insert(schema.chatConversation)
      .values({ type: "channel", createdBy: owner, nudgeAgentId: nudge })
      .returning();

    await t.test("a failed outbox insert rolls back the message and conversation snapshot", async () => {
      await pg.exec("alter table trigger_occurrence add constraint reject_test_event check (false) not valid");
      await assert.rejects(chat.sendMessage(conv.id, owner, "must roll back"));
      assert.equal((await db.select().from(schema.chatMessage)).length, 0);
      assert.equal((await db.select().from(schema.chatConversation))[0].lastMessageAt, null);
      await pg.exec("alter table trigger_occurrence drop constraint reject_test_event");
    });

    await t.test("a watched activity is durable and later activity debounces its pending delivery", async () => {
      const first = await chat.sendMessage(conv.id, owner, "first");
      await chat.sendMessage(conv.id, owner, "second");
      const rows = await db.select().from(schema.triggerOccurrence);
      assert.equal(rows.length, 2);
      assert.equal(rows.find((row) => row.eventId === first.id)?.status, "superseded");
      assert.equal(rows.filter((row) => row.status === "pending").length, 1);
      assert.equal(rows[0].handler, "chat.nudge");
      assert.equal(rows[0].dueAt.getTime() - rows[0].event.occurredAt, 300_000);
      await db.delete(schema.triggerOccurrence);
    });

    await t.test("a retry deadline cannot make an older observation supersede fresh activity", async () => {
      const older: TriggerEvent = {
        id: randomUUID(),
        type: CHAT_ACTIVITY_EVENT,
        version: 1,
        scopeId: conv.id,
        subjectId: conv.id,
        occurredAt: Date.now() - 600_000,
        data: { nudgeAgentId: nudge },
      };
      await db.transaction((tx) => insertTriggerEvent(tx, older, [CHAT_NUDGE_TRIGGER]));
      const lease = await repo.claimDue(Date.now(), 90_000);
      assert.ok(lease);
      await repo.fail(lease.occurrence.id, lease.token, "retry", Date.now() + 900_000);
      const fresh = { ...older, id: randomUUID(), occurredAt: older.occurredAt + 1 };
      await db.transaction((tx) => insertTriggerEvent(tx, fresh, [CHAT_NUDGE_TRIGGER]));
      const pending = await db
        .select()
        .from(schema.triggerOccurrence)
        .where(eq(schema.triggerOccurrence.status, "pending"));
      assert.equal(pending.length, 1);
      assert.equal(pending[0].eventId, fresh.id);
      await db.delete(schema.triggerOccurrence);
    });

    const event: TriggerEvent = {
      id: randomUUID(),
      type: CHAT_ACTIVITY_EVENT,
      version: 1,
      scopeId: conv.id,
      subjectId: conv.id,
      occurredAt: Date.now() - 600_000,
      data: { nudgeAgentId: nudge },
    };

    await t.test("out-of-order events and old redelivery cannot replace a newer pending observation", async () => {
      const newer = { ...event, id: randomUUID(), occurredAt: event.occurredAt + 1_000 };
      await db.transaction((tx) => insertTriggerEvent(tx, newer, [CHAT_NUDGE_TRIGGER]));
      await db.transaction((tx) => insertTriggerEvent(tx, event, [CHAT_NUDGE_TRIGGER]));
      await db.transaction((tx) => insertTriggerEvent(tx, event, [CHAT_NUDGE_TRIGGER]));
      const pending = await db
        .select()
        .from(schema.triggerOccurrence)
        .where(eq(schema.triggerOccurrence.status, "pending"));
      assert.equal(pending.length, 1);
      assert.equal(pending[0].eventId, newer.id);
      const otherScope = { ...newer, id: randomUUID(), scopeId: "another-scope" };
      await db.transaction((tx) => insertTriggerEvent(tx, otherScope, [CHAT_NUDGE_TRIGGER]));
      assert.equal(
        (await db.select().from(schema.triggerOccurrence).where(eq(schema.triggerOccurrence.status, "pending"))).length,
        2,
      );
      await db.delete(schema.triggerOccurrence);
    });
    await db
      .update(schema.chatConversation)
      .set({ lastMessageAt: new Date(event.occurredAt) })
      .where(eq(schema.chatConversation.id, conv.id));

    await t.test("one event can match multiple rules, and redelivery cannot duplicate either occurrence", async () => {
      const rules = [CHAT_NUDGE_TRIGGER, { ...CHAT_NUDGE_TRIGGER, id: "second.rule" }];
      await db.transaction((tx) => insertTriggerEvent(tx, event, rules));
      await db.transaction((tx) => insertTriggerEvent(tx, event, rules));
      assert.equal((await db.select().from(schema.triggerOccurrence)).length, 2);
      await db.delete(schema.triggerOccurrence).where(eq(schema.triggerOccurrence.triggerId, "second.rule"));
    });

    await t.test("lease expiry transfers ownership without losing a saved decision", async () => {
      const now = Date.now();
      const first = await repo.claimDue(now, 90_000);
      assert.ok(first);
      assert.equal(await repo.claimDue(now, 90_000), null);
      assert.equal(await repo.saveCheckpoint(first.occurrence.id, first.token, { decision: "persisted" }), true);
      await db
        .update(schema.triggerOccurrence)
        .set({ leaseUntil: new Date(now - 1) })
        .where(eq(schema.triggerOccurrence.id, first.occurrence.id));
      assert.equal(await repo.renew(first.occurrence.id, first.token, now, 90_000), false);
      const second = await repo.claimDue(now, 90_000);
      assert.ok(second);
      assert.notEqual(first.token, second.token);
      assert.equal(second.occurrence.attempts, 2);
      assert.deepEqual(second.occurrence.checkpoint, { decision: "persisted" });
      assert.equal(await repo.saveCheckpoint(first.occurrence.id, first.token, { decision: "stale" }), false);
      await repo.complete(first.occurrence.id, first.token);
      assert.equal((await db.select().from(schema.triggerOccurrence))[0].status, "running");

      const input = {
        occurrenceId: second.occurrence.id,
        token: second.token,
        conversationId: conv.id,
        nudgeAgentId: nudge,
        observedAt: event.occurredAt,
        verdict: "suggest_user" as const,
        reason: "unfinished",
        message: "A useful reminder",
        consecutive: 1,
      };
      await assert.rejects(publication.commit({ ...input, token: first.token }), /lease lost/);
      assert.equal(await publication.commit(input), true);
      assert.equal(await publication.commit(input), false);
      assert.equal(await publication.hasCommitted(second.occurrence.id), true);
      assert.equal((await db.select().from(schema.chatNudgeRun)).length, 1);
      assert.equal(
        (await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, second.occurrence.id))).length,
        1,
      );
      await repo.complete(second.occurrence.id, second.token);
    });

    await t.test("new activity during evaluation prevents stale publication", async () => {
      const fresh = { ...event, id: randomUUID(), occurredAt: event.occurredAt + 1 };
      await db.transaction((tx) => insertTriggerEvent(tx, fresh, [CHAT_NUDGE_TRIGGER]));
      const lease = await repo.claimDue(Date.now(), 90_000);
      assert.ok(lease);
      assert.equal(
        await publication.commit({
          occurrenceId: lease.occurrence.id,
          token: lease.token,
          conversationId: conv.id,
          nudgeAgentId: nudge,
          observedAt: fresh.occurredAt,
          verdict: "suggest_user",
          reason: "stale evaluation",
          message: "must not appear",
          consecutive: 1,
        }),
        false,
      );
      assert.equal(await publication.hasCommitted(lease.occurrence.id), false);
      await repo.fail(lease.occurrence.id, lease.token, "evaluation failed", null);
      assert.equal(await repo.claimDue(Date.now(), 90_000), null);
    });

    await t.test("nudge messages never arm themselves; unbound channels do not produce occurrences", async () => {
      const before = (await db.select().from(schema.triggerOccurrence)).length;
      const message = await chat.createAgentMessage(conv.id, nudge);
      await chat.finalizeAgentMessage(message.id, conv.id, nudge, [{ type: "text", text: "nudge" }], "completed");
      assert.equal((await db.select().from(schema.triggerOccurrence)).length, before);
      await db
        .update(schema.chatConversation)
        .set({ nudgeAgentId: null })
        .where(eq(schema.chatConversation.id, conv.id));
      await chat.sendMessage(conv.id, owner, "unwatched");
      assert.equal((await db.select().from(schema.triggerOccurrence)).length, before);
    });

    await t.test("publication retries reuse the persisted decision and publish once", async () => {
      const observedAt = Date.now() - 600_000;
      const [freshConv] = await db
        .insert(schema.chatConversation)
        .values({
          type: "channel",
          createdBy: owner,
          nudgeAgentId: nudge,
          lastMessageAt: new Date(observedAt),
        })
        .returning();
      await db.transaction((tx) =>
        insertTriggerEvent(
          tx,
          {
            ...event,
            id: randomUUID(),
            scopeId: freshConv.id,
            subjectId: freshConv.id,
            occurredAt: observedAt,
          },
          [CHAT_NUDGE_TRIGGER],
        ),
      );
      let evaluations = 0;
      const handler = createNudgeTriggerHandler({
        db,
        policy: {
          async evaluate() {
            evaluations++;
            return { kind: "act", reason: "unfinished", action: { kind: "suggest_user", message: "Saved decision" } };
          },
        },
      });
      const service = createEventTriggerService({ repo, dispatcher: handler }, { batchSize: 1, retryDelayMs: 0 });
      await pg.exec("alter table chat_nudge_run add constraint reject_test_publication check (false) not valid");
      await service.processDue();
      const [pending] = await db
        .select()
        .from(schema.triggerOccurrence)
        .where(eq(schema.triggerOccurrence.status, "pending"));
      assert.ok(pending.checkpoint);
      assert.equal(evaluations, 1);
      assert.equal(await publication.hasCommitted(pending.id), false);
      await pg.exec("alter table chat_nudge_run drop constraint reject_test_publication");
      await service.processDue();
      assert.equal(evaluations, 1);
      assert.equal(await publication.hasCommitted(pending.id), true);
      assert.equal(
        (await db.select().from(schema.triggerOccurrence).where(eq(schema.triggerOccurrence.id, pending.id)))[0].status,
        "completed",
      );
      await service.processDue();
      assert.equal((await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, pending.id))).length, 1);
    });
    await t.test("clearing a conversation invalidates pending triggers without evaluating them", async () => {
      const observedAt = Date.now() - 600_000;
      const [freshConv] = await db
        .insert(schema.chatConversation)
        .values({
          type: "channel",
          createdBy: owner,
          nudgeAgentId: nudge,
          lastMessageAt: new Date(observedAt),
        })
        .returning();
      const eventId = randomUUID();
      await db.transaction((tx) =>
        insertTriggerEvent(
          tx,
          {
            ...event,
            id: eventId,
            scopeId: freshConv.id,
            subjectId: freshConv.id,
            occurredAt: observedAt,
          },
          [CHAT_NUDGE_TRIGGER],
        ),
      );
      await chat.clearMessages(freshConv.id);
      const handler = createNudgeTriggerHandler({
        db,
        policy: {
          async evaluate() {
            assert.fail("cleared conversation must not be evaluated");
          },
        },
      });
      await createEventTriggerService({ repo, dispatcher: handler }).processDue();
      const [row] = await db
        .select()
        .from(schema.triggerOccurrence)
        .where(eq(schema.triggerOccurrence.eventId, eventId));
      assert.equal(row.status, "completed");
      assert.equal(await publication.hasCommitted(row.id), false);
    });
  } finally {
    await pg.close();
  }
});
