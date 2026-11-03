import type { ProactiveHold } from "@aibuddy/common";

import type { proactiveHold } from "@/db/schemas/proactive-control";

export function toProactiveHold(row: typeof proactiveHold.$inferSelect): ProactiveHold {
  return {
    id: row.id,
    conversationId: row.conversationId,
    requirement: row.requirement,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    releasedBy: row.releasedBy,
    releasedAt: row.releasedAt?.getTime() ?? null,
    releaseReason: row.releaseReason,
  };
}
