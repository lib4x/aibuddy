import type { ProactiveAssessmentResult, ProactiveEvaluationInput } from "@aibuddy/common";

import { createAssessmentPipeline } from "../pipelines/assessment-pipeline";
import type { PipelineContext } from "../pipelines/pipeline";
import { generateProactiveAssessment, type ProactiveAssessmentModel } from "./assessment-model";

export interface ProactiveAssessmentService {
  /** Assesses captured evidence through the typed pipeline; never executes or dispatches work. */
  evaluate(
    input: ProactiveEvaluationInput,
    modelId: string,
    signal?: AbortSignal,
    context?: PipelineContext,
  ): Promise<ProactiveAssessmentResult>;
}
export interface ProactiveAssessmentServiceDeps {
  model?: ProactiveAssessmentModel;
  now?: () => number;
}
export function createProactiveAssessmentService(
  deps: ProactiveAssessmentServiceDeps = {},
): ProactiveAssessmentService {
  const pipeline = createAssessmentPipeline({
    model: deps.model ?? { generate: generateProactiveAssessment },
    now: deps.now ?? Date.now,
  });
  return {
    async evaluate(input, modelId, signal, context = {}) {
      const result = await pipeline.run({ input, modelId }, { ...context, signal, pipeline: "assessment" });
      return result.kind === "stop" ? result.result : result.value;
    },
  };
}
