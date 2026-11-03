import type { z } from "zod";

import type {
  proactiveAssessmentSchema,
  proactiveEvaluationInputSchema,
  proactiveEvidenceSchema,
  proactiveScenarioSchema,
} from "../schemas/proactive";

export type ProactiveAssessment = z.infer<typeof proactiveAssessmentSchema>;
export type ProactiveEvaluationInput = z.infer<typeof proactiveEvaluationInputSchema>;
export type ProactiveEvidence = z.infer<typeof proactiveEvidenceSchema>;
export type ProactiveScenario = z.infer<typeof proactiveScenarioSchema>;

export interface ProactiveValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ProactiveAssessmentResult {
  status: "valid" | "invalid_input" | "invalid_output" | "rejected" | "model_error";
  proposedDecision: ProactiveAssessment | null;
  modelOutput: unknown;
  issues: ProactiveValidationIssue[];
  error: string | null;
  /** Assessment itself has no dispatch capability, even when a proposed act is valid. */
  disposition: "recorded_only";
}
