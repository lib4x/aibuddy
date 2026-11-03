import { z } from "zod";

const identifier = z.string().trim().min(1).max(300);
const text = z.string().trim().min(1).max(4000);
const identifiers = z.array(identifier).max(64);
const coverage = z.enum(["complete", "partial", "unknown"]);
const check = z
  .object({
    status: z.enum(["pass", "fail", "unknown"]),
    reason: text,
    evidence_ids: identifiers,
  })
  .strict();

export const proactiveEvidenceSchema = z
  .object({
    id: identifier,
    source: identifier,
    scopeId: identifier,
    fact: text,
    kind: z.enum(["fact", "authorization", "human_instruction"]),
    trust: z.enum(["system", "verified_human", "untrusted"]),
    observedAt: z.number().int(),
    expiresAt: z.number().int().nullable(),
  })
  .strict();

export const proactiveRuleSchema = z
  .object({
    id: identifier,
    enabled: z.boolean(),
    effect: z.enum(["allow", "deny"]),
    applicability: text,
    requiredEvidenceIds: identifiers,
    anyEvidenceIds: identifiers,
    actions: identifiers,
    scopeIds: identifiers,
    priority: z.number().int().nullable(),
    conflictsWith: identifiers,
  })
  .strict();

export const proactiveScenarioSchema = z
  .object({
    id: identifier,
    version: identifier,
    name: text,
    responsibility: text,
    scopeIds: identifiers,
    rules: z.array(proactiveRuleSchema).max(32),
    conflictResolution: z.enum(["reject", "higher_priority"]),
    evidenceRequirements: text,
    riskCostTiming: text,
    completionStopResume: text,
    readTools: identifiers,
    wakeMechanisms: identifiers,
    observationMaxMs: z.number().int().nonnegative(),
    expiryActions: z.array(z.enum(["ignore", "reassess", "escalate"])).max(3),
    escalationRuleIds: identifiers,
  })
  .strict();

export const proactiveEvaluationInputSchema = z
  .object({
    version: z.literal(1),
    mode: z.enum(["observe", "active"]),
    capturedAt: z.number().int(),
    businessKey: identifier,
    controlStateKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    scenario: proactiveScenarioSchema,
    event: z.object({ id: identifier, type: identifier, scopeId: identifier, subjectId: identifier }).strict(),
    evidence: z.array(proactiveEvidenceSchema).max(64),
    existingTasks: z
      .array(
        z
          .object({
            id: identifier,
            kind: z.enum(["task", "chat_wake_action", "team", "proactive_action"]),
            scopeId: identifier,
            status: z.enum(["active", "completed", "failed", "cancelled"]),
            acceptsInput: z.boolean(),
            subscribed: z.boolean(),
            evidenceId: identifier,
          })
          .strict(),
      )
      .max(32),
    activeHolds: z
      .array(
        z
          .object({
            id: identifier,
            scopeId: identifier,
            evidenceId: identifier,
            requirement: z.enum(["stop", "wait"]),
          })
          .strict(),
      )
      .max(32),
    coverage: z.object({ holds: coverage, ownership: coverage }).strict(),
    permissions: z.object({ scopeIds: identifiers, allowedActions: identifiers }).strict(),
    evidenceGaps: z.array(text).max(32),
  })
  .strict();

/** Provider-facing shape is a top-level object. Cross-field and authorization checks run in core. */
export const proactiveAssessmentSchema = z
  .object({
    decision: z.enum(["act", "route_existing", "observe", "ignore", "escalate", "unavailable"]),
    summary: text,
    evidence: z.array(z.object({ id: identifier, source: identifier, fact: text }).strict()).max(64),
    checks: z
      .object({
        relevance: check,
        action_basis: check,
        authorization: check,
        readiness: check,
        ownership: check,
        boundaries: check,
        holds: check,
        necessity: check,
      })
      .strict(),
    rule_assessments: z
      .array(
        z
          .object({
            rule_id: identifier,
            status: z.enum(["matched", "not_matched", "unknown"]),
            reason: text,
            evidence_ids: identifiers,
          })
          .strict(),
      )
      .max(32),
    existing_task_id: identifier.nullable(),
    action_contract: z
      .object({
        goal: text,
        authorization_rule_ids: identifiers,
        scope: identifiers,
        allowed_actions: identifiers,
        excluded_actions: identifiers,
        completion_conditions: z.array(text).min(1).max(16),
        stop_conditions: z.array(text).min(1).max(16),
        deduplication_key: identifier,
      })
      .strict()
      .nullable(),
    wake_condition: z
      .object({
        mechanism: identifier,
        condition: text,
        deadline: z.iso.datetime(),
        on_expiry: z.enum(["ignore", "reassess", "escalate"]),
      })
      .strict()
      .nullable(),
    human_question: text.nullable(),
    missing_evidence: z
      .array(z.object({ item: text, reason: text, retry_condition: text.nullable() }).strict())
      .max(32),
  })
  .strict();
