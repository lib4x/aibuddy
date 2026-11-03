import type { ChatMessageItem } from "@aibuddy/common";
import { getLogger } from "@aibuddy/logger";

import type {
  ProactiveDispatchCheck,
  ProactiveDispatchRepository,
  ProactiveExecutionOutcome,
  ProactiveReservationOutcome,
} from "../../../repositories/proactive-dispatch-repository";
import { createAuthorizationPipeline } from "./authorization-pipeline";
import { createPipeline, type Pipeline, type PipelineContext, type PipelineObserver } from "./pipeline";

export interface ActionPipelineExit {
  reason: "disabled" | "idle";
}
export interface ActionPipelineDeps {
  repo: ProactiveDispatchRepository;
  enabled(): boolean;
  onPublished?(conversationId: string, message: ChatMessageItem): void | Promise<void>;
  onStage?: PipelineObserver;
}
export interface ActionPipelines {
  dispatch: Pipeline<void, ProactiveReservationOutcome, ActionPipelineExit>;
  execution: Pipeline<void, ProactiveExecutionOutcome, ActionPipelineExit>;
}
export function createActionPipelines(deps: ActionPipelineDeps): ActionPipelines {
  const authorization = createAuthorizationPipeline(deps);
  function checker(context: PipelineContext): ProactiveDispatchCheck {
    return async (candidate, fresh) => {
      const result = await authorization.run(
        { candidate, fresh },
        {
          ...context,
          pipeline: "authorization",
          evaluationId: candidate.evaluationId,
          occurrenceId: candidate.input.event.id,
          ...(candidate.actionId ? { actionId: candidate.actionId } : {}),
        },
      );
      return result.kind === "stop" ? result.result : result.value;
    };
  }
  const enabled = {
    name: "check-execution-switch",
    run: () =>
      deps.enabled()
        ? { kind: "continue" as const, value: undefined }
        : { kind: "stop" as const, result: { reason: "disabled" as const } },
  };
  const dispatch = createPipeline<void, ActionPipelineExit>()
    .pipe<void>(enabled)
    .pipe<ProactiveReservationOutcome>({
      name: "reserve-intent-transaction",
      async run(_input, context) {
        const outcome = await deps.repo.dispatchNext(checker(context), context.signal);
        return outcome ? { kind: "continue", value: outcome } : { kind: "stop", result: { reason: "idle" } };
      },
    });
  const execution = createPipeline<void, ActionPipelineExit>()
    .pipe<void>(enabled)
    .pipe<ProactiveExecutionOutcome>({
      name: "execute-intent-transaction",
      async run(_input, context) {
        const outcome = await deps.repo.consumeNext(checker(context), context.signal);
        return outcome ? { kind: "continue", value: outcome } : { kind: "stop", result: { reason: "idle" } };
      },
    })
    .pipe<ProactiveExecutionOutcome>({
      name: "publish-after-commit",
      run(outcome) {
        if (outcome.status === "published") {
          const failed = () => {
            try {
              getLogger("proactive-dispatch").warn("proactive.broadcast_failed", { actionId: outcome.actionId });
            } catch {}
          };
          try {
            void Promise.resolve(
              deps.onPublished?.(outcome.publication.conversationId, outcome.publication.message),
            ).catch(failed);
          } catch {
            failed();
          }
        }
        return { kind: "continue", value: outcome };
      },
    });
  return { dispatch, execution };
}
