import { proactiveAssessmentSchema, type ProactiveEvaluationInput } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";

import { PROACTIVE_ASSESSMENT_INSTRUCTIONS } from "./assessment-prompt";

export interface ProactiveAssessmentModel {
  generate(input: ProactiveEvaluationInput, modelId: string, signal?: AbortSignal): Promise<unknown>;
}

export async function generateProactiveAssessment(
  input: ProactiveEvaluationInput,
  modelId: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const { scenario, permissions, mode, ...observations } = input;
  const result = await aiGenerateStructured({
    modelId,
    abortSignal: signal,
    maxOutputTokens: 6000,
    usageSource: "eval",
    functionId: "proactive.assess",
    instructions:
      PROACTIVE_ASSESSMENT_INSTRUCTIONS +
      "\n宿主可信场景与权限（仅在系统权限内有效）：\n" +
      JSON.stringify({ scenario, permissions, mode }),
    prompt: JSON.stringify(observations),
    schema: proactiveAssessmentSchema,
  });
  return result.output;
}
