/**
 * TeamEventBus — pub/sub primitive for team coordination events.
 *
 * Decouples "who emits an event" from "who listens for it" so we can swap
 * the transport without touching coordinator logic. Mirrors the JobQueue
 * dual-implementation pattern (`infra/job-queue.ts`):
 *
 *   In-process (default)  — `createInMemoryTeamEventBus()` here
 *                           Used by single-instance deployments + tests.
 *   Cross-process (future) — Redis pub/sub / BullMQ events
 *                            Lives in `apps/server/src/infra/` when added.
 *
 * Scope of this abstraction:
 *   ✓ Coordinator's task/member/message state transitions
 *   ✗ Team UI updates flowing to Lead's SSE writer
 *     (`team-execution.ts` still calls `parentContext.writeTransient` directly —
 *     that path is in-process by design as long as members run on the Lead's node)
 *
 * When member execution itself moves cross-process (e.g. BullMQ workers), the
 * UI-update path needs its own forwarder (member emits → bus → Lead-side
 * subscriber → writer). That's a separate refactor; this file is the foundation.
 */

import { EventEmitter } from "node:events";

import type { TeamChangeType } from "@zapvol/common";

export type { TeamChangeType };

export interface TeamChangeEvent {
  teamId: string;
  type: TeamChangeType;
  at: number;
  /**
   * Optional payload — populated only for event types that need routing
   * info downstream. Today's only consumer is team-wake-bridge, which uses
   * mailFrom/mailTo to decide whether a mail_sent event wakes the Lead, a
   * specific member, or all members (for broadcasts). Future event types
   * can add their own fields here without breaking existing subscribers.
   */
  mailFrom?: string;
  /** memberId or "broadcast" */
  mailTo?: string;
  /** team_task.id (for task_* events) */
  taskId?: string;
  /** team_member.id (for member-targeted events) */
  memberId?: string;
}

export type TeamEventListener = (event: TeamChangeEvent) => void;

/** Unsubscribe callback returned by `subscribe` — call once to detach. */
export type TeamEventUnsubscribe = () => void;

export interface TeamEventBus {
  /** Publish a team event. Fire-and-forget — implementations may be sync or async. */
  emit(event: TeamChangeEvent): void | Promise<void>;
  /** Listen for events on a specific team. Returns an unsubscribe callback. */
  subscribe(teamId: string, listener: TeamEventListener): TeamEventUnsubscribe;
  /**
   * Listen for events on ALL teams. Used by team-wake-bridge to translate
   * team events into chat-execution wake calls without knowing team IDs
   * upfront. Returns an unsubscribe callback.
   *
   * Implementation note: receives the SAME event objects as `subscribe`,
   * just multiplexed across teams.
   */
  subscribeGlobal(listener: TeamEventListener): TeamEventUnsubscribe;
}

/** Internal channel name used to multiplex all-teams events. */
const GLOBAL_CHANNEL = "change:*";

/**
 * In-process bus backed by Node's EventEmitter. Correct for single-node
 * deployments where Lead's stream + member streams + coordinator all live
 * in the same V8 isolate (the current zapvol architecture — see
 * `team-execution.ts` which uses fire-and-forget `void runMemberStream(...)`).
 */
export function createInMemoryTeamEventBus(): TeamEventBus {
  const emitter = new EventEmitter();
  // Default 10 trips a warning once a team has several listeners (waitForChange
  // can have one Lead listener plus diagnostic subscribers in tests). Global
  // subscribers (team-wake-bridge) add one more across all teams.
  emitter.setMaxListeners(50);

  return {
    emit(event) {
      emitter.emit(`change:${event.teamId}`, event);
      emitter.emit(GLOBAL_CHANNEL, event);
    },
    subscribe(teamId, listener) {
      const key = `change:${teamId}`;
      emitter.on(key, listener);
      return () => emitter.off(key, listener);
    },
    subscribeGlobal(listener) {
      emitter.on(GLOBAL_CHANNEL, listener);
      return () => emitter.off(GLOBAL_CHANNEL, listener);
    },
  };
}
