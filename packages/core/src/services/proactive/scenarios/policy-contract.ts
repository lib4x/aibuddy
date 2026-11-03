/** Native two-outcome policy contract. Six-outcome, evidence-backed proposals live in assessment/. */
/** A business decision is separate from delivery and from the action's outcome. */
export type ProactiveDecision<TAction> =
  | { kind: "ignore"; reason: string }
  | { kind: "act"; reason: string; action: TAction };

export interface ProactiveService<TContext, TAction> {
  /** Evaluate without executing business actions; errors propagate rather than becoming ignore. */
  evaluate(context: TContext, signal?: AbortSignal): Promise<ProactiveDecision<TAction>>;
}
