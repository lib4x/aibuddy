import { getLogger } from "@aibuddy/logger";

import type { ProactiveDispatchOutcome } from "../../../repositories/proactive-dispatch-repository";
import { createActionPipelines, type ActionPipelineDeps } from "../pipelines/action-pipeline";
import type { ActionPipelineExit } from "../pipelines/action-pipeline";
import type { Pipeline } from "../pipelines/pipeline";

export interface ProactiveDispatchService {
  processDue(signal?: AbortSignal): Promise<void>;
}
export interface ProactiveDispatchServiceDeps extends ActionPipelineDeps {}
export function createProactiveDispatchService(deps: ProactiveDispatchServiceDeps): ProactiveDispatchService {
  const pipelines = createActionPipelines(deps);
  async function drain<TOutcome extends ProactiveDispatchOutcome>(
    pipeline: Pipeline<void, TOutcome, ActionPipelineExit>,
    name: string,
    signal?: AbortSignal,
  ): Promise<void> {
    for (let i = 0; i < 5 && !signal?.aborted; i++) {
      try {
        const result = await pipeline.run(undefined, { signal, pipeline: name, onStage: deps.onStage });
        if (result.kind === "stop") break;
        getLogger("proactive-dispatch").info("proactive.action_outcome", {
          phase: name,
          status: result.value.status,
          evaluationId: result.value.evaluationId,
          actionId: result.value.actionId,
        });
      } catch (error) {
        if (signal?.aborted) return;
        getLogger("proactive-dispatch").error("proactive.phase_failed", {
          phase: name,
          errorName: error instanceof Error ? error.name : "UnknownFailure",
        });
        break;
      }
    }
  }
  return {
    async processDue(signal) {
      await drain(pipelines.dispatch, "dispatch", signal);
      await drain(pipelines.execution, "execution", signal);
    },
  };
}
