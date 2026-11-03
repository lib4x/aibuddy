import {
  proactiveEvaluationInputSchema,
  type ProactiveEvaluationInput,
  type ProactiveValidationIssue,
} from "@aibuddy/common";

import { validateProactiveInput } from "../assessment/input-validator";
import { createPipeline, type Pipeline } from "./pipeline";

export interface ContextPipelineExit {
  reason: "superseded" | "invalid_context";
  issues: ProactiveValidationIssue[];
}
export interface ContextPipelineDeps<TEvent> {
  /** Collect all snapshot components in one host consistency boundary. */
  capture(event: TEvent): Promise<ProactiveEvaluationInput | null>;
  persist(event: TEvent, input: ProactiveEvaluationInput): Promise<void>;
}
export function createContextPipeline<TEvent>(
  deps: ContextPipelineDeps<TEvent>,
): Pipeline<TEvent, ProactiveEvaluationInput, ContextPipelineExit> {
  return createPipeline<TEvent, ContextPipelineExit>()
    .pipe<{ event: TEvent; input: ProactiveEvaluationInput }>({
      name: "capture-consistent-context",
      async run(event) {
        const input = await deps.capture(event);
        return input
          ? { kind: "continue", value: { event, input } }
          : { kind: "stop", result: { reason: "superseded", issues: [] } };
      },
    })
    .pipe<{ event: TEvent; input: ProactiveEvaluationInput }>({
      name: "validate-context",
      run({ event, input }) {
        const parsed = proactiveEvaluationInputSchema.safeParse(input);
        const issues = parsed.success
          ? validateProactiveInput(parsed.data)
          : parsed.error.issues.map((issue) => ({
              code: "input_schema",
              path: issue.path.join("."),
              message: issue.message,
            }));
        return issues.length || !parsed.success
          ? { kind: "stop", result: { reason: "invalid_context", issues } }
          : { kind: "continue", value: { event, input: parsed.data } };
      },
    })
    .pipe<ProactiveEvaluationInput>({
      name: "persist-evaluation-input",
      async run({ event, input }) {
        await deps.persist(event, input);
        return { kind: "continue", value: input };
      },
    });
}
