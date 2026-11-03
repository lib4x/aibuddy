import type { ProactiveEvaluationInput, ProactiveValidationIssue } from "@aibuddy/common";

export function validateProactiveInput(input: ProactiveEvaluationInput): ProactiveValidationIssue[] {
  const issues: ProactiveValidationIssue[] = [];
  for (const [path, ids] of [
    ["evidence", input.evidence.map((item) => item.id)],
    ["scenario.rules", input.scenario.rules.map((item) => item.id)],
    ["existingTasks", input.existingTasks.map((item) => item.id)],
    ["activeHolds", input.activeHolds.map((item) => item.id)],
  ] as const) {
    if (new Set(ids).size !== ids.length)
      issues.push({ code: "duplicate_input_id", path, message: "Identifiers must be unique" });
  }
  for (const hold of input.activeHolds) {
    const source = input.evidence.find((item) => item.id === hold.evidenceId);
    if (
      !source ||
      source.scopeId !== hold.scopeId ||
      source.kind !== "human_instruction" ||
      source.trust === "untrusted"
    ) {
      issues.push({ code: "unverified_hold", path: "activeHolds", message: hold.id });
    }
  }
  for (const task of input.existingTasks) {
    const source = input.evidence.find((item) => item.id === task.evidenceId);
    if (!source || source.scopeId !== task.scopeId || source.trust === "untrusted") {
      issues.push({ code: "unverified_ownership", path: "existingTasks", message: task.id });
    }
  }
  return issues;
}
