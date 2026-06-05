import { and, asc, desc, eq, isNull, lt, ne } from "drizzle-orm";

import type {
  CompactionEntry,
  EntryConfidence,
  EntryContent,
  EntryType,
  ZapvolMessage,
} from "@zapvol/common";
import type { CompactionRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { taskCompaction, taskCompactionLog, taskMessage } from "../db/schemas";

type TaskCompactionRow = typeof taskCompaction.$inferSelect;

function toCompactionEntry(row: TaskCompactionRow): CompactionEntry {
  return {
    id: row.id,
    taskId: row.taskId,
    assistantId: row.assistantId,
    entryType: row.entryType as EntryType,
    content: JSON.parse(row.content) as EntryContent,
    confidence: row.confidence as EntryConfidence,
    addedAt: new Date(row.addedAt),
    supersededByEntryId: row.supersededByEntryId ?? null,
    supersededAt: row.supersededAt != null ? new Date(row.supersededAt) : null,
    supersededReason: row.supersededReason ?? null,
  };
}

function parseJsonOrNull(v: string | null | undefined): unknown {
  return v ? JSON.parse(v) : null;
}

export function createTaskCompactionRepository(db: DesktopDatabase): CompactionRepository {
  return {
    async findActiveEntries(taskId) {
      // Filter on supersededAt (authoritative retirement timestamp), not
      // supersededByEntryId — the latter can be null for valid pure-abandonment
      // supersessions that have no replacement entry.
      const rows = await db
        .select()
        .from(taskCompaction)
        .where(and(eq(taskCompaction.taskId, taskId), isNull(taskCompaction.supersededAt)))
        .orderBy(asc(taskCompaction.id));
      return rows.map(toCompactionEntry);
    },

    async findEntriesByType(taskId, entryType) {
      const rows = await db
        .select()
        .from(taskCompaction)
        .where(
          and(
            eq(taskCompaction.taskId, taskId),
            eq(taskCompaction.entryType, entryType),
            isNull(taskCompaction.supersededAt),
          ),
        )
        .orderBy(asc(taskCompaction.addedAt));
      return rows.map(toCompactionEntry);
    },

    async appendEntries(taskId, entries) {
      if (entries.length === 0) return [];
      const now = Date.now();
      const rows = await db
        .insert(taskCompaction)
        .values(
          entries.map((e) => ({
            taskId,
            entryType: e.entryType,
            content: JSON.stringify(e.content),
            confidence: e.confidence,
            assistantId: e.assistantId,
            addedAt: now,
          })),
        )
        .returning();
      return rows.map(toCompactionEntry);
    },

    async supersedeEntries(taskId, supersessions) {
      if (supersessions.length === 0) return;
      const now = Date.now();
      // All-or-nothing: a partial batch would leave the active-entries view in
      // an inconsistent state (some entries supersede, others still active).
      await db.transaction(async (tx) => {
        for (const s of supersessions) {
          await tx
            .update(taskCompaction)
            .set({
              supersededByEntryId: s.byEntryId,
              supersededAt: now,
              supersededReason: s.reason ?? null,
            })
            .where(
              and(
                eq(taskCompaction.taskId, taskId),
                eq(taskCompaction.id, s.entryId),
                isNull(taskCompaction.supersededAt),
              ),
            );
        }
      });
    },

    async findTurnMessages(taskId, assistantId) {
      const assistant = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            eq(taskMessage.id, assistantId),
            eq(taskMessage.role, "assistant"),
          ),
        )
        .limit(1)
        .then((r) => r[0]);
      if (!assistant) return null;

      const prev = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            lt(taskMessage.sequenceNumber, assistant.sequenceNumber),
            ne(taskMessage.role, "meta"),
          ),
        )
        .orderBy(desc(taskMessage.sequenceNumber))
        .limit(1)
        .then((r) => r[0]);

      const rows = prev ? [prev, assistant] : [assistant];
      // `parts` must be an array in ZapvolMessage shape — never null/undefined.
      // Empty array is a safer fallback than null for downstream consumers
      // (toModelMessages, message renderers) that don't null-check.
      return rows.map((r) => ({
        id: r.id,
        role: r.role as ZapvolMessage["role"],
        parts: (parseJsonOrNull(r.parts) ?? []) as ZapvolMessage["parts"],
        metadata: parseJsonOrNull(r.metadata) as ZapvolMessage["metadata"],
      })) as ZapvolMessage[];
    },

    async commitExtraction(taskId, params) {
      const now = Date.now();
      // better-sqlite3 drizzle: db.transaction is synchronous internally but
      // wraps an async callback. Same shape as PG impl.
      return await db.transaction(async (tx) => {
        // 1. INSERT new entries.
        const insertedRows =
          params.newEntries.length === 0
            ? []
            : await tx
                .insert(taskCompaction)
                .values(
                  params.newEntries.map((e) => ({
                    taskId,
                    entryType: e.entryType,
                    content: JSON.stringify(e.content),
                    confidence: e.confidence,
                    assistantId: e.assistantId,
                    addedAt: now,
                  })),
                )
                .returning();
        const insertedEntries = insertedRows.map(toCompactionEntry);

        // 2. Resolve + UPDATE supersessions.
        const resolved = params.resolveSupersessions(params.rawSupersessions, insertedEntries);
        for (const s of resolved) {
          await tx
            .update(taskCompaction)
            .set({
              supersededByEntryId: s.byEntryId,
              supersededAt: now,
              supersededReason: s.reason ?? null,
            })
            .where(
              and(
                eq(taskCompaction.taskId, taskId),
                eq(taskCompaction.id, s.entryId),
                isNull(taskCompaction.supersededAt),
              ),
            );
        }

        // 3. Mark extraction job ready.
        await tx
          .update(taskCompactionLog)
          .set({
            status: "ready",
            completedAt: now,
            fallbackTier: params.fallbackTier,
            addedEntryCount: insertedEntries.length,
            supersededEntryCount: resolved.length,
            error: null,
          })
          .where(
            and(
              eq(taskCompactionLog.taskId, params.extractionRow.taskId),
              eq(taskCompactionLog.assistantId, params.extractionRow.assistantId),
            ),
          );

        return { insertedEntries };
      });
    },

    async findPrevAssistantId(taskId, assistantId) {
      const current = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            eq(taskMessage.id, assistantId),
            eq(taskMessage.role, "assistant"),
          ),
        )
        .limit(1)
        .then((r) => r[0]);
      if (!current) return null;

      const prev = await db
        .select()
        .from(taskMessage)
        .where(
          and(
            eq(taskMessage.taskId, taskId),
            eq(taskMessage.role, "assistant"),
            lt(taskMessage.sequenceNumber, current.sequenceNumber),
          ),
        )
        .orderBy(desc(taskMessage.sequenceNumber))
        .limit(1)
        .then((r) => r[0]);
      return prev?.id ?? null;
    },
  };
}
