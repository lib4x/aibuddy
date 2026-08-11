/**
 * NudgeScheduler — per-conversation debounced timer for the chat-channel Nudge agent.
 *
 * Different from `Scheduler` (cron-based, long-lived rules): each arm is a one-shot
 * delayed job, and re-arming the same conversation cancels the prior job before
 * enqueueing the new one. Used to implement the rule "fire Nudge analysis 5 min
 * after the last message — but if a new message arrives, restart the countdown".
 *
 * Server impl: BullMQ delayed job keyed by `nudge:${conversationId}` — remove + add.
 * Desktop impl (future): in-process setTimeout map.
 */

export interface NudgeScheduler {
  /**
   * Schedule a Nudge fire for `conversationId` `delayMs` from now, cancelling
   * any previously-armed fire on this conversation. Idempotent — safe to call
   * on every message write.
   */
  armNudge(conversationId: string, delayMs: number): Promise<void>;
  /**
   * Cancel any pending Nudge fire for `conversationId`. Idempotent — no-op
   * if nothing is scheduled.
   */
  cancelNudge(conversationId: string): Promise<void>;
}
