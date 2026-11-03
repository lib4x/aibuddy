import type { ProactiveAssessmentResult, ProactiveEvaluationInput } from "@aibuddy/common";

import { validateProactiveReadiness, type ProactiveReadinessResult } from "./readiness-validator";

export type { ProactiveReadinessResult } from "./readiness-validator";

/** Compatibility read facade. Transactional pipelines use the shared pure validator directly. */
export interface ProactiveReadinessService {
  check(
    input: ProactiveEvaluationInput,
    result: ProactiveAssessmentResult,
    signal?: AbortSignal,
  ): Promise<ProactiveReadinessResult>;
}

export interface ProactiveReadinessServiceDeps {
  /** Trusted host adapter must reload the same event's current evidence, permissions and ownership. */
  loadFreshInput(input: ProactiveEvaluationInput, signal?: AbortSignal): Promise<ProactiveEvaluationInput>;
  now?: () => number;
}

export function createProactiveReadinessService(deps: ProactiveReadinessServiceDeps): ProactiveReadinessService {
  return {
    async check(input, result, signal) {
      let fresh: ProactiveEvaluationInput;
      try {
        signal?.throwIfAborted();
        fresh = await deps.loadFreshInput(input, signal);
        signal?.throwIfAborted();
      } catch (error) {
        if (signal?.aborted) throw error;
        return {
          status: "unavailable",
          issues: [
            {
              code: "evidence_unavailable",
              path: "readiness",
              message: "Current evidence could not be read; retry when the reader recovers",
            },
          ],
          disposition: "checked_only",
        };
      }
      return validateProactiveReadiness(input, result, fresh, (deps.now ?? Date.now)());
    },
  };
}
