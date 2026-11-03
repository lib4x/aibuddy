import {
  createEvaluationPipeline,
  createProactiveAssessmentService,
  type PipelineObserver,
  type ProactiveAssessmentService,
} from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import type { ProactiveEvaluationQueue } from "@/repositories/proactive-evaluation-repository";

import { observeProactivePipeline } from "./pipeline-observer";

export interface ProactiveEvaluationService {
  processDue(signal?: AbortSignal): Promise<void>;
}
export interface ProactiveEvaluationServiceDeps {
  repo: ProactiveEvaluationQueue;
  assessor?: ProactiveAssessmentService;
  onStage?: PipelineObserver;
}

/** Generic assessment processing. No scenario-specific reads, executor or notification port. */
export function createProactiveEvaluationService(deps: ProactiveEvaluationServiceDeps): ProactiveEvaluationService {
  const log = createLogger("proactive-evaluation");
  const assessor = deps.assessor ?? createProactiveAssessmentService();
  const pipeline = createEvaluationPipeline({
    assessor,
    persist: (request, result) => deps.repo.complete(request.id, request.token, result),
  });
  return {
    async processDue(signal) {
      for (let i = 0; i < 5 && !signal?.aborted; i++) {
        const job = await deps.repo.claim(Date.now());
        if (!job) return;
        const controller = new AbortController();
        const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        let renewing: Promise<void> | undefined;
        const heartbeat = setInterval(() => {
          if (renewing) return;
          renewing = deps.repo
            .renew(job.id, job.token)
            .then((owned) => {
              if (!owned) controller.abort("lease_lost");
            })
            .catch(() => controller.abort("renewal_failed"))
            .finally(() => {
              renewing = undefined;
            });
        }, 30_000);
        try {
          const result = await pipeline.run(job, {
            signal: combined,
            pipeline: "evaluation",
            evaluationId: job.id,
            occurrenceId: job.input.event.id,
            onStage: deps.onStage ?? observeProactivePipeline,
          });
          if (result.kind === "stop") log.info("proactive.evaluation_lease_lost", { evaluationId: job.id });
        } catch (error) {
          if (controller.signal.reason === "lease_lost") {
            log.info("proactive.evaluation_lease_lost", { evaluationId: job.id });
          } else {
            const reason = signal?.aborted
              ? "shutdown"
              : controller.signal.reason === "renewal_failed"
                ? "renewal_failed"
                : "processing_failed";
            const recovery = await deps.repo.recover(job.id, job.token, reason);
            log.info("proactive.evaluation_recovery", { evaluationId: job.id, reason, recovery });
          }
        } finally {
          clearInterval(heartbeat);
          await renewing;
        }
      }
    },
  };
}
