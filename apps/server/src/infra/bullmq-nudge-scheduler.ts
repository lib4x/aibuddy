/**
 * BullMQ-backed NudgeScheduler — debounced delayed jobs keyed by conversationId.
 *
 * armNudge: remove any existing job with jobId=`nudge:${convId}`, then add a fresh
 * delayed job. The remove-then-add sequence is what makes each new message reset
 * the countdown — BullMQ won't honor a second `add()` with the same jobId on its
 * own (it dedupes silently without rescheduling).
 *
 * cancelNudge: same remove, no add. Used when a conversation transitions to a
 * "Nudge disabled" state (admin cleared nudgeAgentId) or on shutdown cleanup.
 */

import type { Queue } from "bullmq";

import type { NudgeScheduler } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

const log = createLogger("nudge-scheduler");

const FIRE_JOB_NAME = "chat.nudge.fire";

function jobIdFor(conversationId: string): string {
  return `nudge:${conversationId}`;
}

export function createBullMQNudgeScheduler(nudgeQueue: Queue): NudgeScheduler {
  return {
    async armNudge(conversationId, delayMs) {
      const jobId = jobIdFor(conversationId);
      // Remove first — silently ignore if the job is gone or already processing.
      // Without this, a second add() with the same jobId is a no-op in BullMQ,
      // and the prior (shorter) delay would fire instead of the rearmed one.
      try {
        const existing = await nudgeQueue.getJob(jobId);
        if (existing) await existing.remove();
      } catch (err) {
        // Job may have transitioned to active mid-remove — that's fine, the new
        // add below will queue another one and the worker's race-guard catches
        // the "fired too soon" case.
        log.warn("nudge.rearm_remove_failed", {
          conversationId,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      await nudgeQueue.add(
        FIRE_JOB_NAME,
        { conversationId },
        {
          jobId,
          delay: delayMs,
          attempts: 1,
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 50 },
        },
      );
      log.debug("nudge.armed", { conversationId, delayMs });
    },

    async cancelNudge(conversationId) {
      const jobId = jobIdFor(conversationId);
      try {
        const existing = await nudgeQueue.getJob(jobId);
        if (existing) await existing.remove();
        log.debug("nudge.cancelled", { conversationId });
      } catch (err) {
        log.warn("nudge.cancel_failed", {
          conversationId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
}
