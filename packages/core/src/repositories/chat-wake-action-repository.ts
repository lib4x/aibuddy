import type { ChatWakeAction } from "@aibuddy/common";

export type { ChatWakeAction, ChatWakeActionStatus } from "@aibuddy/common";

export interface ChatWakeActionLease {
  action: ChatWakeAction;
  token: string;
}

export interface ChatWakeMessage {
  id: string;
  createdAt: string;
}

export interface ChatWakeActionRepository {
  /** Reconcile expired running actions from their message terminal state; never replay unknown effects. */
  reconcileExpired(now: number): Promise<void>;
  /** Claim pending or abandoned accepted work. Accepted means no agent effects have started. */
  claimDue(now: number): Promise<ChatWakeActionLease | null>;
  renew(id: string, token: string): Promise<boolean>;
  /** Under the conversation lock: create the fixed message + mark running; null means access/target/source changed. */
  start(id: string, token: string): Promise<ChatWakeMessage | null>;
  defer(id: string, token: string): Promise<void>;
  cancelPending(conversationId: string): Promise<void>;
  /** Retry only before start; running failures are terminal because tools may have acted. */
  fail(id: string, token: string, error: string): Promise<void>;
  finish(id: string, token: string, status: "completed" | "cancelled" | "error"): Promise<void>;
}
