import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";

import { CHAT_ACTIVITY_EVENT, CHAT_NUDGE_TRIGGER } from "@aibuddy/common";
import { createChatWakeActionService } from "@aibuddy/core";

import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createChatRepository } from "../repositories/chat-repository";
import { createChatWakeActionRepository } from "../repositories/chat-wake-action-repository";
import { createNudgeTriggerRepository } from "../repositories/nudge-trigger-repository";
import { createProactiveControlRepository } from "../repositories/proactive-control-repository";
import { createTriggerRepository, insertTriggerEvent } from "../repositories/trigger-repository";

test("durable chat wake lifecycle", async (t) => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries) {
      await pg.exec(readFileSync(new URL(`../../drizzle/${entry.tag}.sql`, import.meta.url), "utf8"));
    }
    const db = drizzle(pg, { schema }) as unknown as Database;
    const repo = createChatWakeActionRepository(db);
    const triggers = createTriggerRepository(db);
    const publication = createNudgeTriggerRepository(db);
    const owner = randomUUID(),
      lead = randomUUID(),
      nudge = randomUUID();
    await db.insert(schema.user).values({ id: owner, name: "Owner", email: "owner@wake.test" });
    await db.insert(schema.agent).values([
      { id: lead, slug: "wake-lead", name: "Lead" },
      { id: nudge, slug: "wake-nudge", name: "Nudge" },
    ]);

    async function prepare() {
      const observedAt = Date.now() - 600_000;
      const [conv] = await db
        .insert(schema.chatConversation)
        .values({
          type: "channel",
          createdBy: owner,
          defaultAgentId: lead,
          nudgeAgentId: nudge,
          lastMessageAt: new Date(observedAt),
        })
        .returning();
      await db.insert(schema.chatMember).values([
        { conversationId: conv.id, memberType: "user", userId: owner, role: "owner" },
        { conversationId: conv.id, memberType: "agent", agentId: lead },
      ]);
      await db.transaction((tx) =>
        insertTriggerEvent(
          tx,
          {
            id: randomUUID(),
            type: CHAT_ACTIVITY_EVENT,
            version: 1,
            scopeId: conv.id,
            subjectId: conv.id,
            occurredAt: observedAt,
            data: { nudgeAgentId: nudge },
          },
          [CHAT_NUDGE_TRIGGER],
        ),
      );
      const lease = await triggers.claimDue(Date.now(), 90_000);
      assert.ok(lease);
      return {
        occurrenceId: lease.occurrence.id,
        token: lease.token,
        conversationId: conv.id,
        nudgeAgentId: nudge,
        observedAt,
        verdict: "continue_agent" as const,
        reason: "unfinished",
        message: "Continue the analysis",
        consecutive: 1,
      };
    }

    async function enqueue() {
      const input = await prepare();
      assert.equal(await publication.commit(input), true);
      await triggers.complete(input.occurrenceId, input.token);
      const [action] = await db
        .select()
        .from(schema.chatWakeAction)
        .where(eq(schema.chatWakeAction.sourceMessageId, input.occurrenceId));
      assert.ok(action);
      return action;
    }
    async function state(id: string) {
      return (await db.select().from(schema.chatWakeAction).where(eq(schema.chatWakeAction.id, id)))[0];
    }
    async function expire(id: string) {
      await db
        .update(schema.chatWakeAction)
        .set({ leaseUntil: new Date(0) })
        .where(eq(schema.chatWakeAction.id, id));
    }

    await t.test("reminder, audit and wake intent commit atomically", async () => {
      const input = await prepare();
      await pg.exec("alter table chat_wake_action add constraint reject_wake check (false) not valid");
      await assert.rejects(publication.commit(input));
      assert.equal(await publication.hasCommitted(input.occurrenceId), false);
      assert.equal(
        (await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, input.occurrenceId))).length,
        0,
      );
      await pg.exec("alter table chat_wake_action drop constraint reject_wake");
      assert.equal(await publication.commit(input), true);
      assert.equal(await publication.commit(input), false);
      const rows = await db
        .select()
        .from(schema.chatWakeAction)
        .where(eq(schema.chatWakeAction.sourceMessageId, input.occurrenceId));
      assert.equal(rows.length, 1);
      assert.notEqual(rows[0].id, input.occurrenceId);
      await repo.cancelPending(input.conversationId);
      await triggers.complete(input.occurrenceId, input.token);
    });

    await t.test("a human hold fences both publication and already queued wake start", async () => {
      const controls = createProactiveControlRepository(db);
      const input = await prepare();
      const hold = await controls.addHold(owner, {
        conversationId: input.conversationId,
        requirement: "wait",
        reason: "Wait for review",
        requestId: randomUUID(),
      });
      assert.ok(hold);
      assert.equal(await publication.commit(input), false);
      assert.equal(await publication.hasCommitted(input.occurrenceId), false);
      await controls.releaseHold(owner, hold.id, "Review complete");
      assert.equal(await publication.commit(input), true);
      await triggers.complete(input.occurrenceId, input.token);
      const next = await controls.addHold(owner, {
        conversationId: input.conversationId,
        requirement: "stop",
        reason: "Stop before execution",
        requestId: randomUUID(),
      });
      assert.ok(next);
      const lease = await repo.claimDue(Date.now());
      assert.ok(lease);
      assert.equal(await repo.start(lease.action.id, lease.token), null);
      assert.equal(
        (await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, lease.action.id))).length,
        0,
      );
      await repo.cancelPending(input.conversationId);
    });

    await t.test("busy work survives with no failure penalty and later executes once", async () => {
      const action = await enqueue();
      let busy = true,
        effects = 0;
      const service = createChatWakeActionService({
        repo,
        executor: {
          async executeWake(current, token) {
            if (busy) return { kind: "busy" };
            const message = await repo.start(current.id, token);
            assert.ok(message);
            assert.equal(message.id, action.id);
            assert.equal((await state(action.id)).status, "running");
            effects++;
            await createChatRepository(db, { actionId: current.id, token }).finalizeAgentMessage(
              current.id,
              current.conversationId,
              current.agentId,
              [{ type: "text", text: "Done" }],
              "completed",
            );
            return { kind: "finished", status: "completed" };
          },
        },
      });
      await service.processDue();
      assert.equal((await state(action.id)).status, "pending");
      assert.equal((await state(action.id)).failureCount, 0);
      busy = false;
      await db
        .update(schema.chatWakeAction)
        .set({ nextAttemptAt: new Date(0) })
        .where(eq(schema.chatWakeAction.id, action.id));
      await service.processDue();
      await service.processDue();
      assert.equal(effects, 1);
      assert.equal((await state(action.id)).status, "succeeded");
    });

    await t.test("abandoned acceptance is reclaimed with the same action id and a new owner", async () => {
      const action = await enqueue();
      const first = await repo.claimDue(Date.now());
      assert.ok(first);
      await expire(action.id);
      const second = await repo.claimDue(Date.now());
      assert.ok(second);
      assert.equal(first.action.id, second.action.id);
      assert.notEqual(first.token, second.token);
      await assert.rejects(repo.start(action.id, first.token));
      await repo.start(action.id, second.token);
      await assert.rejects(repo.start(action.id, second.token));
      await createChatRepository(db, { actionId: action.id, token: second.token }).finalizeAgentMessage(
        action.id,
        action.conversationId,
        lead,
        [],
        "cancelled",
      );
      await repo.finish(action.id, second.token, "cancelled");
      assert.equal((await state(action.id)).status, "cancelled");
    });

    await t.test("a persisted completed reply repairs a missing action acknowledgement after restart", async () => {
      const action = await enqueue();
      const lease = await repo.claimDue(Date.now());
      assert.ok(lease);
      await repo.start(action.id, lease.token);
      await createChatRepository(db, { actionId: action.id, token: lease.token }).finalizeAgentMessage(
        action.id,
        action.conversationId,
        lead,
        [{ type: "text", text: "Persisted" }],
        "completed",
      );
      await expire(action.id);
      await repo.reconcileExpired(Date.now());
      assert.equal((await state(action.id)).status, "succeeded");
      assert.equal(await repo.claimDue(Date.now()), null);
    });

    await t.test("an interrupted running action fails without replay, and its stale writer is fenced", async () => {
      const action = await enqueue();
      const lease = await repo.claimDue(Date.now());
      assert.ok(lease);
      await repo.start(action.id, lease.token);
      await expire(action.id);
      await repo.reconcileExpired(Date.now());
      assert.equal((await state(action.id)).status, "failed");
      await assert.rejects(
        createChatRepository(db, { actionId: action.id, token: lease.token }).finalizeAgentMessage(
          action.id,
          action.conversationId,
          lead,
          [{ type: "text", text: "stale success" }],
          "completed",
        ),
        /lease lost/,
      );
      const [message] = await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, action.id));
      assert.equal(message.status, "error");
      assert.equal(await repo.renew(action.id, lease.token), false);
      assert.equal(await repo.claimDue(Date.now()), null);
    });

    await t.test("executor acceptance alone cannot mark an unfinished response successful", async () => {
      const action = await enqueue();
      await createChatWakeActionService({
        repo,
        executor: {
          async executeWake(current, token) {
            await repo.start(current.id, token);
            return { kind: "finished", status: "completed" };
          },
        },
      }).processDue();
      assert.equal((await state(action.id)).status, "failed");
    });

    await t.test("revoked membership is rechecked before start and pre-start failures are bounded", async () => {
      const action = await enqueue();
      await db.delete(schema.chatMember).where(eq(schema.chatMember.conversationId, action.conversationId));
      const service = createChatWakeActionService({
        repo,
        executor: {
          async executeWake(current, token) {
            const message = await repo.start(current.id, token);
            if (!message) throw new Error("Owner access revoked");
            assert.fail("revoked owner must not start");
          },
        },
      });
      for (let i = 0; i < 3; i++) {
        await service.processDue();
        await db
          .update(schema.chatWakeAction)
          .set({ nextAttemptAt: new Date(0) })
          .where(eq(schema.chatWakeAction.id, action.id));
      }
      assert.equal((await state(action.id)).status, "failed");
      assert.equal((await db.select().from(schema.chatMessage).where(eq(schema.chatMessage.id, action.id))).length, 0);
    });

    await t.test("clearing a conversation cancels pending work and prevents late writes", async () => {
      const action = await enqueue();
      const lease = await repo.claimDue(Date.now());
      assert.ok(lease);
      await repo.start(action.id, lease.token);
      await createChatRepository(db).clearMessages(action.conversationId);
      assert.equal((await state(action.id)).status, "cancelled");
      await assert.rejects(
        createChatRepository(db, { actionId: action.id, token: lease.token }).finalizeAgentMessage(
          action.id,
          action.conversationId,
          lead,
          [],
          "completed",
        ),
      );
      assert.equal(await repo.claimDue(Date.now()), null);
    });
  } finally {
    await pg.close();
  }
});
