import type { RbacAuditEntry } from "@aibuddy/common";

export function computeAuditResult(entry: Pick<RbacAuditEntry, "action">): "success" | "conflict" | "failed" {
  return entry.action.endsWith(".conflict") ? "conflict" : entry.action.endsWith(".failed") ? "failed" : "success";
}
export function getAuditRequestId(
  entry: Pick<RbacAuditEntry, "requestId" | "targetType" | "targetId">,
): number | undefined {
  if (entry.requestId && Number.isSafeInteger(entry.requestId) && entry.requestId > 0) return entry.requestId;
  if (entry.targetType !== "change_request" || !/^\d+$/.test(entry.targetId)) return;
  const id = Number(entry.targetId);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
