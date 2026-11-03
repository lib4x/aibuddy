import type { ProactiveAssessmentResult, ProactiveEvaluationInput } from "@aibuddy/common";

import { PROACTIVE_ASSESSMENT_PROMPT_VERSION } from "../assessment/assessment-prompt";
import type { ProactiveAssessmentService } from "../assessment/assessment-service";
import { createPipeline, type Pipeline } from "./pipeline";

export interface EvaluationRequest {
  id: string;
  token: string;
  input: ProactiveEvaluationInput;
  modelId: string;
  promptVersion: string;
}
export interface EvaluationPipelineDeps {
  assessor: ProactiveAssessmentService;
  persist(request: EvaluationRequest, result: ProactiveAssessmentResult): Promise<EvaluationPersistence>;
}
export type EvaluationPersistence = "saved" | "lease_lost";
export interface EvaluationPipelineExit {
  reason: "lease_lost";
  evaluationId: string;
}
type VersionedRequest =
  | { kind: "supported"; request: EvaluationRequest }
  | { kind: "rejected"; request: EvaluationRequest; result: ProactiveAssessmentResult };
interface EvaluatedRequest {
  request: EvaluationRequest;
  result: ProactiveAssessmentResult;
}
export function createEvaluationPipeline(
  deps: EvaluationPipelineDeps,
): Pipeline<EvaluationRequest, ProactiveAssessmentResult, EvaluationPipelineExit> {
  return createPipeline<EvaluationRequest, EvaluationPipelineExit>()
    .pipe<VersionedRequest>({
      name: "verify-prompt-version",
      run(request) {
        return {
          kind: "continue",
          value:
            request.promptVersion === PROACTIVE_ASSESSMENT_PROMPT_VERSION
              ? { kind: "supported", request }
              : {
                  kind: "rejected",
                  request,
                  result: {
                    status: "invalid_input",
                    proposedDecision: null,
                    modelOutput: null,
                    issues: [
                      {
                        code: "prompt_version_mismatch",
                        path: "promptVersion",
                        message: "Queued prompt is not supported by this runtime",
                      },
                    ],
                    error: null,
                    disposition: "recorded_only",
                  },
                },
        };
      },
    })
    .pipe<EvaluatedRequest>({
      name: "evaluate-snapshot",
      async run(value, context) {
        const result =
          value.kind === "rejected"
            ? value.result
            : await deps.assessor.evaluate(value.request.input, value.request.modelId, context.signal, context);
        return { kind: "continue", value: { request: value.request, result } };
      },
    })
    .pipe<ProactiveAssessmentResult>({
      name: "persist-evaluation-result",
      async run({ request, result }) {
        const persisted = await deps.persist(request, result);
        return persisted === "saved"
          ? { kind: "continue", value: result }
          : { kind: "stop", result: { reason: "lease_lost", evaluationId: request.id } };
      },
    });
}
