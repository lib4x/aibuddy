import { createContextPipeline, PROACTIVE_ASSESSMENT_PROMPT_VERSION, type NudgeContext } from "@aibuddy/core";

import type { NudgeContextRepository } from "@/repositories/nudge-context-repository";
import type { ProactiveEvaluationRepository } from "@/repositories/proactive-evaluation-repository";

import { observeProactivePipeline } from "./pipeline-observer";

export interface NudgeObservationService {
  enqueue(occurrenceId: string, context: NudgeContext): Promise<"enqueued" | "superseded">;
}
export interface NudgeObservationServiceDeps {
  repo: ProactiveEvaluationRepository;
  mode?: "observe" | "active";
  context: NudgeContextRepository;
}
interface ContextRequest {
  occurrenceId: string;
  context: NudgeContext;
}
export function createNudgeObservationService(deps: NudgeObservationServiceDeps): NudgeObservationService {
  const pipeline = createContextPipeline<ContextRequest>({
    capture: ({ occurrenceId, context }) =>
      deps.context.captureAssessmentInput(occurrenceId, context, deps.mode ?? "observe"),
    persist: ({ occurrenceId, context }, input) =>
      deps.repo.enqueue(occurrenceId, input, context.modelId, PROACTIVE_ASSESSMENT_PROMPT_VERSION),
  });
  return {
    async enqueue(occurrenceId, context) {
      const result = await pipeline.run(
        { occurrenceId, context },
        { pipeline: "context", occurrenceId, onStage: observeProactivePipeline },
      );
      if (result.kind === "stop") {
        if (result.result.reason === "invalid_context")
          throw new Error("Invalid proactive context: " + JSON.stringify(result.result.issues));
        return "superseded";
      }
      return "enqueued";
    },
  };
}
