import type { Worker } from "bullmq";

import { createChatWakeActionService, createProactiveDispatchService } from "@aibuddy/core";
import { createEventTriggerService } from "@aibuddy/trigger";

import { getRedisClient } from "@/lib/redis";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { createEventTriggerRunner } from "@/jobs/event-trigger-runner";
import { startNudgeFireRunner } from "@/jobs/nudge-fire-runner";
import { createChatWakeActionRepository } from "@/repositories/chat-wake-action-repository";
import { createNudgeContextRepository } from "@/repositories/nudge-context-repository";
import { createProactiveDispatchRepository } from "@/repositories/proactive-dispatch-repository";
import { createProactiveEvaluationRepository } from "@/repositories/proactive-evaluation-repository";
import { createTriggerRepository } from "@/repositories/trigger-repository";
import type { ChatOrchestrator } from "@/services/chat-orchestrator";
import { createNudgeExecutionService } from "@/services/nudge-execution-service";
import { createNudgeTriggerHandler } from "@/services/nudge-trigger-handler";
import { createNudgeObservationService } from "@/services/proactive/nudge-observation-service";
import { observeProactivePipeline } from "@/services/proactive/pipeline-observer";
import { createProactiveEvaluationService } from "@/services/proactive/proactive-evaluation-service";

export interface NudgeSubsystemDeps {
  chatExecutionService: ChatOrchestrator;
}

export interface NudgeSubsystem {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Nudge is the first code-defined event subscription. No Redis dependency. */
export function buildNudgeSubsystem(deps: NudgeSubsystemDeps): NudgeSubsystem {
  const executionEnabled = process.env.PROACTIVE_EXECUTION_ENABLED === "true";
  const evaluationRepo =
    executionEnabled || process.env.PROACTIVE_OBSERVE_ENABLED === "true"
      ? createProactiveEvaluationRepository(db)
      : undefined;
  const observer = evaluationRepo
    ? createNudgeObservationService({
        repo: evaluationRepo,
        mode: executionEnabled ? "active" : "observe",
        context: createNudgeContextRepository(db),
      })
    : undefined;
  const observerRunner = evaluationRepo
    ? createEventTriggerRunner(createProactiveEvaluationService({ repo: evaluationRepo }))
    : undefined;
  const service = createEventTriggerService({
    repo: createTriggerRepository(db),
    dispatcher: createNudgeTriggerHandler({ db, observer, assessmentMode: executionEnabled ? "active" : "observe" }),
  });
  const runner = createEventTriggerRunner(service);
  const dispatchRunner = executionEnabled
    ? createEventTriggerRunner(
        createProactiveDispatchService({
          repo: createProactiveDispatchRepository(db),
          onStage: observeProactivePipeline,
          enabled: () => process.env.PROACTIVE_EXECUTION_ENABLED === "true",
          onPublished: (conversationId, message) =>
            wsHub.broadcast(conversationId, {
              type: "message:new",
              conversationId,
              message: {
                id: message.id,
                senderType: "agent",
                senderId: message.senderId!,
                parts: message.parts,
                status: "completed",
                createdAt: message.createdAt,
              },
            }),
        }),
      )
    : undefined;
  const wakeRunner = createEventTriggerRunner(
    createChatWakeActionService({
      repo: createChatWakeActionRepository(db),
      executor: deps.chatExecutionService,
    }),
  );
  let legacyWorker: Worker | undefined;
  let started = false;
  return {
    async start() {
      if (started) return;
      started = true;
      const redis = getRedisClient();
      if (redis) legacyWorker = startNudgeFireRunner(redis, createNudgeExecutionService(db));
      runner.start();
      wakeRunner.start();
      observerRunner?.start();
      dispatchRunner?.start();
    },
    async stop() {
      await Promise.all([
        runner.stop(),
        wakeRunner.stop(),
        observerRunner?.stop(),
        dispatchRunner?.stop(),
        legacyWorker?.close(),
      ]);
      legacyWorker = undefined;
      started = false;
    },
  };
}
