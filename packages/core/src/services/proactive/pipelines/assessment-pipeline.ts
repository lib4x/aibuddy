import {
  proactiveAssessmentSchema,
  proactiveEvaluationInputSchema,
  type ProactiveAssessment,
  type ProactiveAssessmentResult,
  type ProactiveEvaluationInput,
} from "@aibuddy/common";

import type { ProactiveAssessmentModel } from "../assessment/assessment-model";
import { validateProactiveAssessment } from "../assessment/assessment-validator";
import { validateProactiveInput } from "../assessment/input-validator";
import { createPipeline, type Pipeline } from "./pipeline";

export interface AssessmentRequest {
  input: ProactiveEvaluationInput;
  modelId: string;
}
export interface AssessmentPipelineDeps {
  model: ProactiveAssessmentModel;
  now(): number;
}
function emptyResult(): ProactiveAssessmentResult {
  return {
    status: "invalid_input",
    proposedDecision: null,
    modelOutput: null,
    issues: [],
    error: null,
    disposition: "recorded_only",
  };
}
export function createAssessmentPipeline(
  deps: AssessmentPipelineDeps,
): Pipeline<AssessmentRequest, ProactiveAssessmentResult, ProactiveAssessmentResult> {
  return createPipeline<AssessmentRequest, ProactiveAssessmentResult>()
    .pipe<AssessmentRequest>({
      name: "validate-input",
      run(request) {
        const parsed = proactiveEvaluationInputSchema.safeParse(request.input);
        if (!parsed.success)
          return {
            kind: "stop",
            result: {
              ...emptyResult(),
              issues: parsed.error.issues.map((issue) => ({
                code: "input_schema",
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          };
        const issues = validateProactiveInput(parsed.data);
        if (parsed.data.capturedAt > deps.now())
          issues.push({
            code: "future_snapshot",
            path: "capturedAt",
            message: "Snapshot cannot be captured in the future",
          });
        return issues.length
          ? { kind: "stop", result: { ...emptyResult(), issues } }
          : { kind: "continue", value: { ...request, input: parsed.data } };
      },
    })
    .pipe<{ request: AssessmentRequest; output: unknown }>({
      name: "assess",
      async run(request, context) {
        try {
          context.signal?.throwIfAborted();
          const output = await deps.model.generate(request.input, request.modelId, context.signal);
          context.signal?.throwIfAborted();
          return { kind: "continue", value: { request, output } };
        } catch (error) {
          if (context.signal?.aborted) throw error;
          return {
            kind: "stop",
            result: {
              ...emptyResult(),
              status: "model_error",
              error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
            },
          };
        }
      },
    })
    .pipe<{ request: AssessmentRequest; output: unknown; decision: ProactiveAssessment }>({
      name: "validate-output",
      run({ request, output }) {
        const parsed = proactiveAssessmentSchema.safeParse(output);
        if (!parsed.success)
          return {
            kind: "stop",
            result: {
              ...emptyResult(),
              status: "invalid_output",
              modelOutput: output,
              issues: parsed.error.issues.map((issue) => ({
                code: "output_schema",
                path: issue.path.join("."),
                message: issue.message,
              })),
            },
          };
        return { kind: "continue", value: { request, output, decision: parsed.data } };
      },
    })
    .pipe<ProactiveAssessmentResult>({
      name: "validate-decision",
      run({ request, output, decision }) {
        // A decision describes the immutable captured snapshot. Current freshness is enforced separately at dispatch.
        const issues = validateProactiveAssessment(request.input, decision, request.input.capturedAt);
        return {
          kind: "continue",
          value: {
            ...emptyResult(),
            status: issues.length ? "rejected" : "valid",
            modelOutput: output,
            proposedDecision: decision,
            issues,
          },
        };
      },
    });
}
