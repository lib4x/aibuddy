export interface ProactiveHold {
  id: string;
  conversationId: string;
  requirement: "stop" | "wait";
  reason: string;
  createdBy: string;
  createdAt: number;
  releasedBy: string | null;
  releasedAt: number | null;
  releaseReason: string | null;
}

export interface ProactiveOwnership {
  id: string;
  kind: "task" | "chat_wake_action" | "team" | "proactive_action";
  status: "active" | "completed" | "failed" | "cancelled";
  source: string;
  acceptsInput: boolean;
  subscribed: boolean;
}

export interface ProactiveControlSnapshot {
  holds: ProactiveHold[];
  ownership: ProactiveOwnership[];
  coverage: { holds: "partial" | "complete"; ownership: "partial" | "complete" };
  stateKey: string;
  coverageKey: string;
  truncated: boolean;
  review: ProactiveCoverageReview | null;
  capturedAt: number;
  evidenceGaps: string[];
}

export interface ProactiveCoverageReview {
  id: string;
  reviewedBy: string;
  reviewedAt: number;
  expiresAt: number;
}

export interface ProactiveCoverageReviewInput {
  conversationId: string;
  expectedStateKey: string;
  confirmation: "historical_holds_and_ownership_reconciled";
  note: string;
}
