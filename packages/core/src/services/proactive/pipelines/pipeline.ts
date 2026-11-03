import { getLogger } from "@aibuddy/logger";

export type StageResult<T, TExit> = { kind: "continue"; value: T } | { kind: "stop"; result: TExit };
export interface PipelineEvent {
  readonly pipeline?: string;
  readonly evaluationId?: string;
  readonly actionId?: string;
  readonly occurrenceId?: string;
  readonly stage: string;
  readonly status: "started" | "completed" | "stopped" | "failed";
}
export type PipelineObserver = (event: PipelineEvent) => void | Promise<void>;
export interface PipelineContext {
  readonly pipeline?: string;
  readonly evaluationId?: string;
  readonly actionId?: string;
  readonly occurrenceId?: string;
  readonly signal?: AbortSignal;
  /** Metadata only. Observability must not change business outcomes. */
  readonly onStage?: PipelineObserver;
}
export interface PipelineStage<TInput, TOutput, TExit> {
  readonly name: string;
  run(input: TInput, context: PipelineContext): StageResult<TOutput, TExit> | Promise<StageResult<TOutput, TExit>>;
}
export interface Pipeline<TInput, TOutput, TExit> {
  readonly stages: readonly string[];
  run(input: TInput, context?: PipelineContext): Promise<StageResult<TOutput, TExit>>;
  pipe<TNext>(stage: PipelineStage<TOutput, TNext, TExit>): Pipeline<TInput, TNext, TExit>;
}
function emit(context: PipelineContext, event: PipelineEvent): void {
  const metadata: PipelineEvent = {
    ...event,
    ...(context.pipeline ? { pipeline: context.pipeline } : {}),
    ...(context.evaluationId ? { evaluationId: context.evaluationId } : {}),
    ...(context.actionId ? { actionId: context.actionId } : {}),
    ...(context.occurrenceId ? { occurrenceId: context.occurrenceId } : {}),
  };
  const failed = () => {
    try {
      getLogger("pipeline").warn("pipeline.observer_failed", { stage: metadata.stage, pipeline: metadata.pipeline });
    } catch {
      /* Telemetry remains isolated. */
    }
  };
  try {
    void Promise.resolve(context.onStage?.(metadata)).catch(failed);
  } catch {
    failed();
  }
}
function buildPipeline<TInput, TOutput, TExit>(
  stages: readonly string[],
  run: (input: TInput, context: PipelineContext) => Promise<StageResult<TOutput, TExit>>,
): Pipeline<TInput, TOutput, TExit> {
  return {
    stages: Object.freeze([...stages]),
    async run(input, context = {}) {
      context.signal?.throwIfAborted();
      return run(input, context);
    },
    pipe<TNext>(stage: PipelineStage<TOutput, TNext, TExit>): Pipeline<TInput, TNext, TExit> {
      if (!stage.name.trim() || stages.includes(stage.name))
        throw new Error("Pipeline stage names must be nonempty and unique");

      return buildPipeline([...stages, stage.name], async (input, context) => {
        const previous = await run(input, context);
        if (previous.kind === "stop") return previous;
        context.signal?.throwIfAborted();
        emit(context, { stage: stage.name, status: "started" });
        try {
          const result = await stage.run(previous.value, context);
          emit(context, { stage: stage.name, status: result.kind === "stop" ? "stopped" : "completed" });
          return result;
        } catch (error) {
          emit(context, { stage: stage.name, status: "failed" });
          throw error;
        }
      });
    },
  };
}
/** Immutable typed composition. Persistence, retries and transaction boundaries belong to stage implementations. */
export function createPipeline<TInput, TExit>(): Pipeline<TInput, TInput, TExit> {
  return buildPipeline([], async (value) => ({ kind: "continue", value }));
}
