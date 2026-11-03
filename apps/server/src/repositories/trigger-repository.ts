import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, lte, ne, or, sql } from "drizzle-orm";

import type { EventTrigger, TriggerEvent, TriggerOccurrence } from "@aibuddy/common";
import { buildEventOccurrences, type EventTriggerRepository, type TriggerLease } from "@aibuddy/trigger";

import type { Database } from "@/db";
import { triggerOccurrence } from "@/db/schemas/trigger";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Call inside the same transaction as the business write. One row per matching rule. */
export async function insertTriggerEvent(
  tx: Transaction,
  event: TriggerEvent,
  triggers: readonly EventTrigger[],
): Promise<void> {
  const values = buildEventOccurrences(event, triggers)
    .map((value) => ({ ...value, dueAt: new Date(value.dueAt) }))
    .sort((a, b) => a.triggerId.localeCompare(b.triggerId));
  for (const value of values) {
    if (value.debounceKey) {
      // Serialize debounce updates across publishers, even when they do not share a business-row lock.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${value.debounceKey}))`);
    }
    const [inserted] = await tx
      .insert(triggerOccurrence)
      .values(value)
      .onConflictDoNothing()
      .returning({ id: triggerOccurrence.id });
    if (inserted && value.debounceKey) {
      const [newer] = await tx
        .select({ id: triggerOccurrence.id })
        .from(triggerOccurrence)
        .where(
          and(
            eq(triggerOccurrence.debounceKey, value.debounceKey),
            or(eq(triggerOccurrence.status, "pending"), eq(triggerOccurrence.status, "running")),
            sql`(${triggerOccurrence.event}->>'occurredAt')::bigint > ${event.occurredAt}`,
          ),
        )
        .limit(1);
      if (newer) {
        await tx
          .update(triggerOccurrence)
          .set({
            status: "superseded",
          })
          .where(eq(triggerOccurrence.id, inserted.id));
        continue;
      }
      await tx
        .update(triggerOccurrence)
        .set({
          status: "superseded",
        })
        .where(
          and(
            eq(triggerOccurrence.debounceKey, value.debounceKey),
            eq(triggerOccurrence.status, "pending"),
            sql`(${triggerOccurrence.event}->>'occurredAt')::bigint <= ${event.occurredAt}`,
            ne(triggerOccurrence.id, inserted.id),
          ),
        );
    }
  }
}

export interface TriggerRepository extends EventTriggerRepository {
  /** Store business evaluation before side effects; only the current live owner may write. */
  saveCheckpoint(id: string, token: string, checkpoint: unknown): Promise<boolean>;
}

export function createTriggerRepository(db: Database): TriggerRepository {
  const owned = (id: string, token: string) =>
    and(
      eq(triggerOccurrence.id, id),
      eq(triggerOccurrence.leaseToken, token),
      eq(triggerOccurrence.status, "running"),
      gt(triggerOccurrence.leaseUntil, new Date()),
    );
  return {
    async claimDue(now, leaseMs): Promise<TriggerLease | null> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(triggerOccurrence)
          .where(
            or(
              and(eq(triggerOccurrence.status, "pending"), lte(triggerOccurrence.dueAt, new Date(now))),
              and(eq(triggerOccurrence.status, "running"), lte(triggerOccurrence.leaseUntil, new Date(now))),
            ),
          )
          .orderBy(asc(triggerOccurrence.dueAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!row) return null;
        const token = randomUUID();
        await tx
          .update(triggerOccurrence)
          .set({
            status: "running",
            attempts: sql`${triggerOccurrence.attempts} + 1`,
            leaseToken: token,
            leaseUntil: new Date(now + leaseMs),
          })
          .where(eq(triggerOccurrence.id, row.id));
        const occurrence: TriggerOccurrence = {
          id: row.id,
          triggerId: row.triggerId,
          handler: row.handler,
          event: row.event,
          dueAt: row.dueAt.getTime(),
          attempts: row.attempts + 1,
          checkpoint: row.checkpoint,
        };
        return { occurrence, token };
      });
    },
    async renew(id, token, now, leaseMs) {
      const rows = await db
        .update(triggerOccurrence)
        .set({ leaseUntil: new Date(now + leaseMs) })
        .where(owned(id, token))
        .returning({ id: triggerOccurrence.id });
      return rows.length === 1;
    },
    async saveCheckpoint(id, token, checkpoint) {
      const rows = await db
        .update(triggerOccurrence)
        .set({ checkpoint })
        .where(owned(id, token))
        .returning({ id: triggerOccurrence.id });
      return rows.length === 1;
    },
    async complete(id, token) {
      await db
        .update(triggerOccurrence)
        .set({ status: "completed", leaseToken: null, leaseUntil: null, error: null })
        .where(owned(id, token));
    },
    async fail(id, token, error, retryAt) {
      await db
        .update(triggerOccurrence)
        .set({
          status: retryAt === null ? "failed" : "pending",
          error,
          ...(retryAt !== null ? { dueAt: new Date(retryAt) } : {}),
          leaseToken: null,
          leaseUntil: null,
        })
        .where(owned(id, token));
    },
  };
}
