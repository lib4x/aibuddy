import type { ProactiveAssessment, ProactiveEvaluationInput, ProactiveValidationIssue } from "@aibuddy/common";

export interface AssessmentReferences {
  issues: ProactiveValidationIssue[];
  matchedRuleIds: Set<string>;
  validEvidenceIds: Set<string>;
}

/** Validate provenance and complete rule coverage; prose entailment still requires scenario evaluation. */
export function validateAssessmentReferences(
  input: ProactiveEvaluationInput,
  assessment: ProactiveAssessment,
  now: number,
): AssessmentReferences {
  const issues: ProactiveValidationIssue[] = [];
  const add = (code: string, path: string, message: string) => issues.push({ code, path, message });
  const supplied = new Map(input.evidence.map((item) => [item.id, item]));
  const reported = new Set<string>();
  const validEvidenceIds = new Set<string>();
  for (const item of assessment.evidence) {
    const source = supplied.get(item.id);
    if (reported.has(item.id)) add("duplicate_evidence", "evidence", item.id);
    reported.add(item.id);
    if (!source || source.source !== item.source || !source.fact.includes(item.fact)) {
      add("unverified_evidence", "evidence", `Unknown source or invented quotation: ${item.id}`);
    } else if (!input.scenario.scopeIds.includes(source.scopeId)) {
      add("evidence_scope", "evidence", item.id);
    } else if (source.observedAt > now || (source.expiresAt !== null && source.expiresAt <= now)) {
      add("stale_evidence", "evidence", item.id);
    } else validEvidenceIds.add(item.id);
  }
  const checkRefs = (ids: string[], path: string) => {
    if (new Set(ids).size !== ids.length) add("duplicate_reference", path, "Evidence references must be unique");
    for (const id of ids) if (!validEvidenceIds.has(id)) add("invalid_reference", path, id);
  };
  for (const [name, check] of Object.entries(assessment.checks)) {
    checkRefs(check.evidence_ids, `checks.${name}`);
    if (check.status === "pass" && check.evidence_ids.length === 0) {
      add("unsupported_pass", `checks.${name}`, "A passing check needs concrete evidence");
    }
  }
  const enabled = new Map(input.scenario.rules.filter((rule) => rule.enabled).map((rule) => [rule.id, rule]));
  const seen = new Set<string>();
  const matchedRuleIds = new Set<string>();
  for (const result of assessment.rule_assessments) {
    const rule = enabled.get(result.rule_id);
    if (!rule || seen.has(result.rule_id)) add("rule_coverage", "rule_assessments", result.rule_id);
    seen.add(result.rule_id);
    checkRefs(result.evidence_ids, `rule_assessments.${result.rule_id}`);
    if (rule && result.status === "matched") {
      const missing = rule.requiredEvidenceIds.filter(
        (id) => !validEvidenceIds.has(id) || !result.evidence_ids.includes(id),
      );
      const anyMissing =
        rule.anyEvidenceIds.length > 0 &&
        !rule.anyEvidenceIds.some((id) => validEvidenceIds.has(id) && result.evidence_ids.includes(id));
      if (missing.length || anyMissing || result.evidence_ids.length === 0) {
        add(
          "unsupported_match",
          `rule_assessments.${rule.id}`,
          `Missing required evidence: ${missing.join(", ")}${anyMissing ? "; one anyEvidenceIds source is required" : ""}`,
        );
      } else matchedRuleIds.add(rule.id);
    }
  }
  for (const id of enabled.keys()) if (!seen.has(id)) add("rule_coverage", "rule_assessments", `Missing rule: ${id}`);
  return { issues, matchedRuleIds, validEvidenceIds };
}
