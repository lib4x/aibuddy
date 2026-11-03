import {
  proactiveAssessmentSchema,
  proactiveEvaluationInputSchema,
  type ProactiveAssessmentResult,
  type ProactiveEvaluationInput,
  type ProactiveValidationIssue,
} from "@aibuddy/common";

import { validateProactiveAssessment } from "../assessment/assessment-validator";
import { validateProactiveInput } from "../assessment/input-validator";

export interface ProactiveReadinessResult {
  status: "eligible" | "reassess" | "unavailable";
  issues: ProactiveValidationIssue[];
  /** Eligibility is a read-only preflight, never a dispatch grant or a reserved execution slot. */
  disposition: "checked_only";
}

export function validateProactiveReadiness(
  input: ProactiveEvaluationInput,
  result: ProactiveAssessmentResult,
  fresh: ProactiveEvaluationInput,
  timestamp: number,
): ProactiveReadinessResult {
  const issues: ProactiveValidationIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, path: "readiness", message });
  const finish = (status: ProactiveReadinessResult["status"]): ProactiveReadinessResult => ({
    status,
    issues,
    disposition: "checked_only",
  });
  const original = proactiveEvaluationInputSchema.safeParse(input);
  const proposal = proactiveAssessmentSchema.safeParse(result.proposedDecision);
  if (!original.success || result.status !== "valid" || result.disposition !== "recorded_only" || !proposal.success) {
    add("invalid_proposal", "Only a schema-valid recorded assessment may enter preflight");
    return finish("reassess");
  }
  if (!["act", "route_existing"].includes(proposal.data.decision)) {
    add("not_actionable", "Preflight accepts only proposed act or route_existing");
    return finish("reassess");
  }
  issues.push(
    ...validateProactiveInput(original.data),
    ...validateProactiveAssessment(original.data, proposal.data, original.data.capturedAt),
  );
  if (issues.length) return finish("reassess");
  if (original.data.capturedAt > timestamp || original.data.capturedAt < timestamp - 300_000) {
    add("expired_proposal", "Reassess proposals older than five minutes");
    return finish("reassess");
  }
  const parsed = proactiveEvaluationInputSchema.safeParse(fresh);
  if (!parsed.success) {
    add("invalid_fresh_input", "Current host snapshot did not satisfy the input schema");
    return finish("unavailable");
  }
  const current = parsed.data;
  if (
    current.capturedAt > timestamp ||
    current.capturedAt < timestamp - 60_000 ||
    current.capturedAt < original.data.capturedAt
  )
    add("stale_snapshot", "The host must reload a current snapshot within 60 seconds");
  if (
    current.businessKey !== original.data.businessKey ||
    JSON.stringify(current.event) !== JSON.stringify(original.data.event) ||
    JSON.stringify(current.scenario) !== JSON.stringify(original.data.scenario)
  )
    add("changed_identity", "Event, business identity and versioned scenario must remain unchanged");
  if (!original.data.controlStateKey || current.controlStateKey !== original.data.controlStateKey)
    add("changed_control_state", "The reviewed control state changed or was not recorded");
  issues.push(...validateProactiveInput(current), ...validateProactiveAssessment(current, proposal.data, timestamp));
  return finish(issues.length ? "reassess" : "eligible");
}
