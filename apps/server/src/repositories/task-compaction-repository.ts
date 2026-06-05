import { and, eq, isNull, lt, ne } from "drizzle-orm";

import type { ZapvolMessage } from "@zapvol/common";
import type { CompactionRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { taskCompaction, taskCompactionLog, taskMessage } from "@/db/schemas";
import { toCompactionEntry } from "@/mappers/compaction-mapper";

export function createTaskCompactionRepository(db: Database): CompactionRepository {
  return {
    async findActiveEntries(taskId) {
      // "Active" = not yet superseded. Filter on `supersededAt` (authoritative
      // retirement timestamp) rather than `supersededByEntryId` — the latter
      // can be null for valid supersessions that have no replacement entry
      // (e.g., pure goal-abandonment turns where extraction produces a
      // supersession without inserting new entries).
      const rows = await db.query.taskCompaction.findMany({
        where: and(eq(taskCompaction.taskId, taskId), isNull(taskCompaction.supersededAt)),
        orderBy: (d, { asc }) => asc(d.id),
      });
      return rows.map(toCompactionEntry);
    },

    async findEntriesByType(taskId, entryType) {
      const rows = await db.query.taskCompaction.findMany({
        where: and(
          eq(taskCompaction.taskId, taskId),
          eq(taskCompaction.entryType, entryType),
          isNull(taskCompaction.supersededAt),
        ),
        orderBy: (d, { asc }) => asc(d.addedAt),
      });
      return rows.map(toCompactionEntry);
    },

    async appendEntries(taskId, entries) {
      if (entries.length === 0) return [];
      const rows = await db
        .insert(taskCompaction)
        .values(
          entries.map((e) => ({
            taskId,
            entryType: e.entryType,
            content: e.content,
            confidence: e.confidence,
            assistantId: e.assistantId,
          })),
        )
        .returning();
      return rows.map(toCompactionEntry);
    },

    async supersedeEntries(taskId, supersessions) {
      if (supersessions.length === 0) return;
      const now = new Date();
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
      // 1) The assistant message itself.
      const assistant = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          eq(taskMessage.id, assistantId),
          eq(taskMessage.role, "assistant"),
        ),
      });
      if (!assistant) return null;

      // 2) The non-meta message immediately preceding it (the user prompt /
      //    tool result / nudge that triggered this assistant turn).
      const prev = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          lt(taskMessage.sequenceNumber, assistant.sequenceNumber),
          ne(taskMessage.role, "meta"),
        ),
        orderBy: (m, { desc }) => desc(m.sequenceNumber),
      });

      const rows = prev ? [prev, assistant] : [assistant];
      // Row → ZapvolMessage: parts/metadata stored as JSONB matches runtime shape;
      // role narrowed by the queries above (meta excluded for prev, "assistant" for itself).
      return rows.map((r) => ({
        id: r.id,
        role: r.role as ZapvolMessage["role"],
        parts: r.parts,
        metadata: r.metadata,
      })) as ZapvolMessage[];
    },

    async commitExtraction(taskId, params) {
      const now = new Date();
      return await db.transaction(async (tx) => {
        // 1. INSERT new entries — returns assigned entry_ids.
        const insertedRows =
          params.newEntries.length === 0
            ? []
            : await tx
                .insert(taskCompaction)
                .values(
                  params.newEntries.map((e) => ({
                    taskId,
                    entryType: e.entryType,
                    content: e.content,
                    confidence: e.confidence,
                    assistantId: e.assistantId,
                  })),
                )
                .returning();
        const insertedEntries = insertedRows.map(toCompactionEntry);

        // 2. Resolve supersession byEntryId from the just-inserted entries, then UPDATE.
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
      // Look up sequence number of the target assistant message.
      const current = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          eq(taskMessage.id, assistantId),
          eq(taskMessage.role, "assistant"),
        ),
      });
      if (!current) return null;

      // Previous assistant message in the same task (greatest seq < current).
      const prev = await db.query.taskMessage.findFirst({
        where: and(
          eq(taskMessage.taskId, taskId),
          eq(taskMessage.role, "assistant"),
          lt(taskMessage.sequenceNumber, current.sequenceNumber),
        ),
        orderBy: (m, { desc }) => desc(m.sequenceNumber),
      });
      return prev?.id ?? null;
    },
  };
}
