/**
 * Nudge subsystem wiring — boots the BullMQ Worker that drives the Nudge fire
 * handler. The scheduler itself is created up-front in index.ts and threaded
 * through chat-service (the arm side) — this module only manages the worker
 * (the fire side).
 *
 * start() / stop() are idempotent. No-op when Redis is missing — fire side is
 * disabled, arm side already noops via the null-scheduler path.
 */

import type { Worker } from "bullmq";

import { createLogger } from "@/lib/logger";
import { getRedisClient } from "@/lib/redis";
import { startNudgeFireRunner } from "@/jobs/nudge-fire-runner";
import type { ChatExecutionService } from "@/services/chat-execution-service";
import { createNudgeExecutionService } from "@/services/nudge-execution-service";

const log = createLogger("nudge-wiring");

export interface NudgeSubsystemDeps {
  chatExecutionService: ChatExecutionService;
}

export function buildNudgeSubsystem(deps: NudgeSubsystemDeps) {
  const redis = getRedisClient();
  const service = createNudgeExecutionService({ chatExecutionService: deps.chatExecutionService });

  let worker: Worker | null = null;
  let started = false;

  return {
    service,

    async start() {
      if (started) return;
      started = true;

      if (redis) {
        worker = startNudgeFireRunner(redis, service);
      } else {
        log.warn(
          "nudge.subsystem_partial",
          {},
          "Redis not configured; nudge fire worker not booted (arm side already disabled)",
        );
      }
    },

    async stop() {
      if (worker) {
        await worker.close();
        worker = null;
      }
    },
  };
}

export type NudgeSubsystem = ReturnType<typeof buildNudgeSubsystem>;
