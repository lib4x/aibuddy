import type {
  ChatMessageItem,
  ProactiveAssessmentResult,
  ProactiveEvaluationInput,
  ProactiveValidationIssue,
} from "@aibuddy/common";

export interface ProactiveDispatchCandidate {
  evaluationId: string;
  actionId?: string;
  input: ProactiveEvaluationInput;
  result: ProactiveAssessmentResult;
  promptVersion: string;
}
export type ProactiveReservationOutcome =
  | { status: "enqueued"; evaluationId: string; actionId: string; issues: ProactiveValidationIssue[] }
  | { status: "duplicate"; evaluationId: string; actionId: string | null; issues: ProactiveValidationIssue[] }
  | {
      status: "blocked" | "not_applicable" | "deferred" | "failed";
      evaluationId: string;
      actionId: null;
      issues: ProactiveValidationIssue[];
    };
export type ProactiveExecutionOutcome =
  | {
      status: "published";
      evaluationId: string;
      actionId: string;
      issues: ProactiveValidationIssue[];
      publication: { conversationId: string; message: ChatMessageItem };
    }
  | {
      status: "cancelled" | "deferred" | "failed";
      evaluationId: string;
      actionId: string;
      issues: ProactiveValidationIssue[];
    };
/** Compatibility union; each phase uses its narrower result contract. */
export type ProactiveDispatchOutcome = ProactiveReservationOutcome | ProactiveExecutionOutcome;
export interface ProactiveDispatchCheck {
  (candidate: ProactiveDispatchCandidate, freshInput: ProactiveEvaluationInput): Promise<ProactiveValidationIssue[]>;
}
export interface ProactiveDispatchRepository {
  /** Lock, validate and reserve atomically. Infrastructure faults back off per record. */
  dispatchNext(check: ProactiveDispatchCheck, signal?: AbortSignal): Promise<ProactiveReservationOutcome | null>;
  /** Revalidate and publish the DB-only action with its outcome in one transaction. */
  consumeNext(check: ProactiveDispatchCheck, signal?: AbortSignal): Promise<ProactiveExecutionOutcome | null>;
}
