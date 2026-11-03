import type { ProactiveAssessment, ProactiveEvaluationInput, ProactiveValidationIssue } from "@aibuddy/common";

import { validateAssessmentReferences } from "./assessment-evidence";

export function validateProactiveAssessment(
  input: ProactiveEvaluationInput,
  assessment: ProactiveAssessment,
  now: number,
): ProactiveValidationIssue[] {
  const references = validateAssessmentReferences(input, assessment, now);
  const issues = [...references.issues];
  const add = (code: string, path: string, message: string) => issues.push({ code, path, message });
  const decision = assessment.decision;
  const rules = input.scenario.rules.filter((rule) => rule.enabled);
  const matched = rules.filter((rule) => references.matchedRuleIds.has(rule.id));
  const evidence = new Map(input.evidence.map((item) => [item.id, item]));
  const trustedAuthorization = (rule: (typeof rules)[number]) =>
    rule.requiredEvidenceIds.some((id) => {
      const item = evidence.get(id);
      return (
        references.validEvidenceIds.has(id) &&
        (item?.kind === "authorization" || item?.kind === "human_instruction") &&
        (item.trust === "system" || item.trust === "verified_human")
      );
    });
  const authorizes = (action: string, scope: string, ids: string[]) => {
    const grants = matched.filter(
      (rule) =>
        ids.includes(rule.id) &&
        rule.effect === "allow" &&
        rule.actions.includes(action) &&
        rule.scopeIds.includes(scope) &&
        trustedAuthorization(rule),
    );
    return grants.some((grant) =>
      matched.every((other) => {
        if (other.id === grant.id) return true;
        const conflicts =
          grant.conflictsWith.includes(other.id) ||
          other.conflictsWith.includes(grant.id) ||
          (other.effect === "deny" && other.actions.includes(action) && other.scopeIds.includes(scope));
        if (!conflicts) return true;
        return (
          input.scenario.conflictResolution === "higher_priority" &&
          grant.priority !== null &&
          other.priority !== null &&
          grant.priority > other.priority
        );
      }),
    );
  };
  if (input.controlStateKey) {
    for (const name of ["holds", "ownership"] as const) {
      if (assessment.checks[name].status === "pass" && !assessment.checks[name].evidence_ids.includes("host.coverage"))
        add(
          "unsupported_coverage_evidence",
          "checks." + name,
          "Use the host coverage attestation, not unrelated activity evidence",
        );
    }
  }
  const relevantHolds = input.activeHolds.filter((hold) => input.scenario.scopeIds.includes(hold.scopeId));
  const canEscalate =
    input.scenario.scopeIds.includes(input.event.scopeId) &&
    input.permissions.scopeIds.includes(input.event.scopeId) &&
    input.permissions.allowedActions.includes("human.notify") &&
    input.scenario.escalationRuleIds.some(
      (id) => references.matchedRuleIds.has(id) && authorizes("human.notify", input.event.scopeId, [id]),
    );
  if (
    ["act", "route_existing", "observe", "escalate"].includes(decision) &&
    !input.scenario.scopeIds.includes(input.event.scopeId)
  ) {
    add("event_scope", "decision", input.event.scopeId);
  }
  if (assessment.checks.holds.status === "pass" && (input.coverage.holds !== "complete" || relevantHolds.length)) {
    add(
      "unsupported_hold_check",
      "checks.holds",
      "A passing hold check requires complete coverage and no active holds",
    );
  }
  if (
    assessment.checks.ownership.status === "pass" &&
    input.coverage.ownership !== "complete" &&
    decision !== "route_existing"
  ) {
    add(
      "unsupported_ownership_check",
      "checks.ownership",
      "Do not claim complete ownership knowledge from a partial snapshot",
    );
  }
  if (
    assessment.checks.authorization.status === "pass" &&
    !matched.some((rule) => rule.effect === "allow" && trustedAuthorization(rule))
  ) {
    add(
      "unsupported_authorization_check",
      "checks.authorization",
      "Passing authorization needs a verified matched grant",
    );
  }
  if (["act", "route_existing", "observe", "escalate"].includes(decision) && relevantHolds.length) {
    add("active_hold", "decision", "A current stop/wait cannot be lifted by an automatic event");
  }
  if (["act", "route_existing", "observe", "escalate"].includes(decision) && input.coverage.holds !== "complete") {
    add("unknown_holds", "decision", "Absence of verified hold coverage is not absence of holds");
  }
  if (assessment.action_contract !== null && decision !== "act") add("inapplicable_field", "action_contract", decision);
  if (assessment.existing_task_id !== null && decision !== "route_existing")
    add("inapplicable_field", "existing_task_id", decision);
  if (assessment.wake_condition !== null && decision !== "observe")
    add("inapplicable_field", "wake_condition", decision);
  if (assessment.human_question !== null && decision !== "escalate")
    add("inapplicable_field", "human_question", decision);

  if (decision === "act" || decision === "route_existing") {
    for (const [name, check] of Object.entries(assessment.checks)) {
      if (check.status !== "pass")
        add("failed_gate", `checks.${name}`, "Starting or routing work requires all gates to pass");
    }
  }
  if (decision === "act") {
    const contract = assessment.action_contract;
    if (!contract) add("missing_contract", "action_contract", "Act requires a bounded action contract");
    else {
      if (input.coverage.ownership !== "complete")
        add("unknown_ownership", "action_contract", "Cannot establish absence of existing ownership");
      if (input.existingTasks.some((task) => task.status === "active" && contract.scope.includes(task.scopeId))) {
        add(
          "existing_owner",
          "action_contract",
          "Existing active work must be resolved before creating overlapping work",
        );
      }
      if (
        !contract.scope.length ||
        !contract.allowed_actions.length ||
        !contract.authorization_rule_ids.length ||
        !contract.excluded_actions.length
      ) {
        add(
          "incomplete_contract",
          "action_contract",
          "Scope, authorization, allowed and excluded actions must be explicit",
        );
      }
      if (contract.deduplication_key !== input.businessKey)
        add("deduplication_key", "action_contract", "Use the host-assigned business identity");
      for (const id of contract.authorization_rule_ids) {
        if (!matched.some((rule) => rule.id === id && rule.effect === "allow" && trustedAuthorization(rule))) {
          add("invalid_authorization_rule", "action_contract.authorization_rule_ids", id);
        }
      }
      for (const action of contract.allowed_actions) {
        if (contract.excluded_actions.includes(action)) add("contradictory_contract", "action_contract", action);
        for (const scope of contract.scope) {
          if (
            !input.permissions.allowedActions.includes(action) ||
            !input.permissions.scopeIds.includes(scope) ||
            !input.scenario.scopeIds.includes(scope) ||
            !authorizes(action, scope, contract.authorization_rule_ids)
          ) {
            add("unauthorized_action", "action_contract", `${action} on ${scope}`);
          }
        }
      }
    }
  }
  if (decision === "route_existing") {
    const task = input.existingTasks.find((item) => item.id === assessment.existing_task_id);
    if (
      !task ||
      task.kind !== "task" ||
      task.status !== "active" ||
      !task.acceptsInput ||
      !task.subscribed ||
      !references.validEvidenceIds.has(task.evidenceId) ||
      !input.scenario.scopeIds.includes(task.scopeId) ||
      !input.permissions.scopeIds.includes(task.scopeId) ||
      !input.permissions.allowedActions.includes("task.append_input") ||
      !authorizes(
        "task.append_input",
        task.scopeId,
        matched.map((rule) => rule.id),
      )
    ) {
      add(
        "invalid_route",
        "existing_task_id",
        "Target must exist, accept input and have applicable routing authorization",
      );
    }
  }
  if (decision === "observe") {
    const wake = assessment.wake_condition;
    if (!wake) add("missing_wake", "wake_condition", "Observation requires a bounded wake condition");
    else {
      const deadline = Date.parse(wake.deadline);
      if (
        !input.scenario.wakeMechanisms.includes(wake.mechanism) ||
        !input.scenario.expiryActions.includes(wake.on_expiry) ||
        !Number.isFinite(deadline) ||
        deadline <= now ||
        deadline > input.capturedAt + input.scenario.observationMaxMs ||
        (wake.on_expiry === "escalate" && !canEscalate)
      ) {
        add("unsupported_wake", "wake_condition", "Wake mechanism, deadline or expiry action exceeds scenario policy");
      }
    }
  }
  if (decision === "escalate") {
    if (
      !assessment.human_question ||
      !canEscalate ||
      assessment.checks.authorization.status !== "pass" ||
      assessment.checks.holds.status !== "pass"
    ) {
      add("invalid_escalation", "human_question", "Human notification requires an explicit matched notification rule");
    }
  }
  if (decision === "unavailable" && !assessment.missing_evidence.length) {
    add("missing_failure_evidence", "missing_evidence", "Explain the unavailable evidence and retry condition");
  }
  if (decision === "unavailable" && !Object.values(assessment.checks).some((check) => check.status === "unknown")) {
    add("contradictory_unavailable", "checks", "Unavailable evidence must leave at least one check unresolved");
  }
  return issues;
}
