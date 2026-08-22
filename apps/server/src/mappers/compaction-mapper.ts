import type { StoredToolCompaction } from "@aibuddy/compaction";

import type { taskToolCompaction } from "@/db/schemas";

type TaskToolCompactionRow = typeof taskToolCompaction.$inferSelect;

// ---- DB → API ----

export function toStoredToolCompaction(row: TaskToolCompactionRow): StoredToolCompaction {
  return {
    toolCallId: row.toolCallId,
    toolName: row.toolName,
    payload: row.payload,
    rawTokens: row.rawTokens ?? null,
    compactedTokens: row.compactedTokens ?? null,
    offloadRef: row.offloadRef ?? null,
    method: (row.method as "trim" | "llm" | null) ?? null,
  };
}
