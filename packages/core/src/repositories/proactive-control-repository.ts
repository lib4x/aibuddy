import type { ProactiveControlSnapshot, ProactiveCoverageReviewInput, ProactiveHold } from "@aibuddy/common";

export interface ProactiveHoldInput {
  conversationId: string;
  requirement: "stop" | "wait";
  reason: string;
  requestId: string;
}

/** Mutations recheck current access inside the transaction; the caller supplies authenticated identity. */
export interface ProactiveControlRepository {
  reviewCoverage(userId: string, input: ProactiveCoverageReviewInput): Promise<boolean>;
  addHold(userId: string, input: ProactiveHoldInput): Promise<ProactiveHold | null>;
  releaseHold(userId: string, id: string, reason: string): Promise<boolean>;
  registerOwnership(userId: string, conversationId: string, taskId: string): Promise<boolean>;
  removeOwnership(userId: string, conversationId: string, taskId: string): Promise<boolean>;
  canRead(userId: string, conversationId: string): Promise<boolean>;
  loadSnapshot(conversationId: string): Promise<ProactiveControlSnapshot>;
}
