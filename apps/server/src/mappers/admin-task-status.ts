export type AdminTaskStatus = "running" | "awaiting_input" | "completed" | "failed" | "aborted" | "interrupted";

/** Same live and terminal status semantics for task oversight and user usage records. */
export function deriveAdminTaskStatus(row: {
  isActive: boolean;
  awaitingUserInputAt: Date | null;
  lastFinishReason: string | null;
}): AdminTaskStatus {
  if (row.isActive) return row.awaitingUserInputAt ? "awaiting_input" : "running";
  if (row.lastFinishReason === "failed") return "failed";
  if (row.lastFinishReason === "aborted") return "aborted";
  if (row.lastFinishReason === "interrupted") return "interrupted";
  return "completed";
}
