import type { ProactiveEvaluationInput, ProactiveValidationIssue } from "@aibuddy/common";

import type { ProactiveDispatchCandidate } from "../../../repositories/proactive-dispatch-repository";
import { PROACTIVE_ASSESSMENT_PROMPT_VERSION } from "../assessment/assessment-prompt";
import { validateChatReminderContract } from "../execution/chat-reminder-contract";
import { validateProactiveReadiness } from "../execution/readiness-validator";
import { createPipeline, type Pipeline } from "./pipeline";

export interface AuthorizationRequest {
  candidate: ProactiveDispatchCandidate;
  fresh: ProactiveEvaluationInput;
}
export interface AuthorizationPipelineDeps {
  enabled(): boolean;
  now?: () => number;
}
export function createAuthorizationPipeline(
  deps: AuthorizationPipelineDeps,
): Pipeline<AuthorizationRequest, ProactiveValidationIssue[], ProactiveValidationIssue[]> {
  return createPipeline<AuthorizationRequest, ProactiveValidationIssue[]>()
    .pipe<AuthorizationRequest>({
      name: "check-mode-and-version",
      run(request) {
        const issues: ProactiveValidationIssue[] = [];
        const add = (code: string, message: string) => issues.push({ code, path: "dispatch", message });
        if (!deps.enabled()) add("execution_disabled", "Active execution is disabled");
        if (request.candidate.input.mode !== "active" || request.fresh.mode !== "active")
          add("observe_only", "Observe records cannot dispatch");
        if (request.candidate.promptVersion !== PROACTIVE_ASSESSMENT_PROMPT_VERSION)
          add("prompt_version_mismatch", "Reassess under the supported prompt");
        return issues.length ? { kind: "stop", result: issues } : { kind: "continue", value: request };
      },
    })
    .pipe<AuthorizationRequest>({
      name: "check-current-readiness",
      run(request) {
        const checked = validateProactiveReadiness(
          request.candidate.input,
          request.candidate.result,
          request.fresh,
          (deps.now ?? Date.now)(),
        );
        return checked.status === "eligible"
          ? { kind: "continue", value: request }
          : { kind: "stop", result: checked.issues };
      },
    })
    .pipe<AuthorizationRequest>({
      name: "check-adapter-contract",
      run(request) {
        const decision = request.candidate.result.proposedDecision!;
        const issues = validateChatReminderContract(decision, request.candidate.input.event.scopeId);
        return issues.length ? { kind: "stop", result: issues } : { kind: "continue", value: request };
      },
    })
    .pipe<ProactiveValidationIssue[]>({
      name: "recheck-execution-switch",
      run() {
        return deps.enabled()
          ? { kind: "continue", value: [] }
          : {
              kind: "stop",
              result: [
                { code: "execution_disabled", path: "dispatch", message: "Execution was disabled during validation" },
              ],
            };
      },
    });
}
