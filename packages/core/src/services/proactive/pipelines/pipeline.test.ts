import { describe, expect, expectTypeOf, it, vi } from "vitest";

import type { ProactiveEvaluationInput } from "@aibuddy/common";

import { PROACTIVE_ASSESSMENT_PROMPT_VERSION } from "../assessment/assessment-prompt";
import { createProactiveDispatchService } from "../execution/action-dispatch-service";
import { parseNudgeCheckpoint } from "../scenarios/nudge-checkpoint";
import { createContextPipeline } from "./context-pipeline";
import { createEvaluationPipeline } from "./evaluation-pipeline";
import { createPipeline, type PipelineEvent, type PipelineStage } from "./pipeline";

describe("typed proactive pipeline", () => {
  it("composes typed stages, exposes immutable order and emits metadata only", async () => {
    const events: PipelineEvent[] = [];
    const pipeline = createPipeline<number, string>()
      .pipe<number>({
        name: "double",
        run(value) {
          return { kind: "continue", value: value * 2 };
        },
      })
      .pipe<string>({
        name: "format",
        async run(value) {
          return { kind: "continue", value: String(value) };
        },
      });
    expectTypeOf(pipeline.run).returns.toEqualTypeOf<
      Promise<{ kind: "continue"; value: string } | { kind: "stop"; result: string }>
    >();
    expect(
      await pipeline.run(4, {
        onStage: (event) => {
          events.push(event);
        },
      }),
    ).toEqual({ kind: "continue", value: "8" });
    expect(pipeline.stages).toEqual(["double", "format"]);
    expect(Object.isFrozen(pipeline.stages)).toBe(true);
    expect(events).toEqual([
      { stage: "double", status: "started" },
      { stage: "double", status: "completed" },
      { stage: "format", status: "started" },
      { stage: "format", status: "completed" },
    ]);
  });
  it("stops without running downstream effects", async () => {
    const effect = vi.fn();
    const pipeline = createPipeline<number, { reason: string }>()
      .pipe<number>({
        name: "guard",
        run() {
          return { kind: "stop", result: { reason: "hold" } };
        },
      })
      .pipe<number>({
        name: "effect",
        run(value) {
          effect();
          return { kind: "continue", value };
        },
      });
    expect(await pipeline.run(1)).toEqual({ kind: "stop", result: { reason: "hold" } });
    expect(effect).not.toHaveBeenCalled();
  });
  it("propagates stage failures without converting faults into business ignore", async () => {
    const events: PipelineEvent[] = [];
    const failure = new Error("reader unavailable");
    const pipeline = createPipeline<void, never>().pipe<void>({
      name: "read",
      run() {
        throw failure;
      },
    });
    await expect(
      pipeline.run(undefined, {
        onStage: (event) => {
          events.push(event);
        },
      }),
    ).rejects.toBe(failure);
    expect(events.at(-1)).toEqual({ stage: "read", status: "failed" });
  });
  it("checks cancellation before stages without pretending committed effects rolled back", async () => {
    const abort = new AbortController();
    let commits = 0;
    const next = vi.fn();
    const pipeline = createPipeline<void, never>()
      .pipe<void>({
        name: "commit",
        run() {
          commits++;
          abort.abort();
          return { kind: "continue", value: undefined };
        },
      })
      .pipe<void>({
        name: "notify",
        run() {
          next();
          return { kind: "continue", value: undefined };
        },
      });
    await expect(pipeline.run(undefined, { signal: abort.signal })).rejects.toThrow();
    expect(commits).toBe(1);
    expect(next).not.toHaveBeenCalled();
    await expect(pipeline.run(undefined, { signal: abort.signal })).rejects.toThrow();
    expect(commits).toBe(1);
  });
  it("observer faults do not affect outcomes and composition does not mutate a prior pipeline", async () => {
    const base = createPipeline<string, never>();
    const fork = base.pipe<number>({
      name: "length",
      run(value) {
        return { kind: "continue", value: value.length };
      },
    });
    expect(base.stages).toEqual([]);
    expect(
      await fork.run("abc", {
        onStage() {
          throw new Error("telemetry");
        },
      }),
    ).toEqual({ kind: "continue", value: 3 });
    expect(() =>
      fork.pipe({
        name: "length",
        run(value) {
          return { kind: "continue", value };
        },
      }),
    ).toThrow();
    if (false) {
      const incompatible: PipelineStage<boolean, string, never> = {
        name: "bad",
        run(value) {
          return { kind: "continue", value: String(value) };
        },
      };
      // @ts-expect-error Stage input must match previous stage output.
      base.pipe(incompatible);
    }
  });
  it("async observer rejections are isolated without hiding stage failures", async () => {
    const unhandled: unknown[] = [];
    const listener = (error: unknown) => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", listener);
    try {
      const pipeline = createPipeline<number, never>().pipe<number>({
        name: "read",
        run(value) {
          return { kind: "continue", value };
        },
      });
      expect(
        await pipeline.run(1, {
          onStage: async () => {
            throw new Error("async telemetry fault");
          },
        }),
      ).toEqual({ kind: "continue", value: 1 });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
  it("dispatch phase failure does not starve queued execution", async () => {
    const consumeNext = vi.fn().mockResolvedValue(null);
    const service = createProactiveDispatchService({
      enabled: () => true,
      repo: { dispatchNext: vi.fn().mockRejectedValue(new Error("candidate failed")), consumeNext },
    });
    await service.processDue();
    expect(consumeNext).toHaveBeenCalledTimes(1);
  });
  it("lost persistence ownership stops the evaluation pipeline instead of reporting a saved result", async () => {
    const events: PipelineEvent[] = [];
    const pipeline = createEvaluationPipeline({
      assessor: {
        evaluate: async () => ({
          status: "model_error",
          proposedDecision: null,
          modelOutput: null,
          issues: [],
          error: "provider offline",
          disposition: "recorded_only",
        }),
      },
      persist: async () => "lease_lost",
    });
    const result = await pipeline.run(
      {
        id: "evaluation-1",
        token: "private-token",
        input: {} as ProactiveEvaluationInput,
        modelId: "test",
        promptVersion: PROACTIVE_ASSESSMENT_PROMPT_VERSION,
      },
      {
        pipeline: "evaluation",
        evaluationId: "evaluation-1",
        onStage: (event) => {
          events.push(event);
        },
      },
    );
    expect(result).toEqual({ kind: "stop", result: { reason: "lease_lost", evaluationId: "evaluation-1" } });
    expect(events.at(-1)).toMatchObject({
      stage: "persist-evaluation-result",
      status: "stopped",
      evaluationId: "evaluation-1",
    });
    expect(JSON.stringify(events)).not.toContain("private-token");
  });

  it("a superseded or malformed context never reaches durable publication", async () => {
    const persist = vi.fn();
    const missing = createContextPipeline({ capture: async () => null, persist });
    expect(await missing.run({})).toEqual({ kind: "stop", result: { reason: "superseded", issues: [] } });
    const malformed = createContextPipeline({
      capture: async () => ({ version: 9 }) as unknown as ProactiveEvaluationInput,
      persist,
    });
    const rejected = await malformed.run({});
    expect(rejected.kind).toBe("stop");
    expect(persist).not.toHaveBeenCalled();
  });
});

describe("versioned Nudge recovery", () => {
  it("recognizes active and skipped checkpoints independently of deployment mode", () => {
    expect(
      parseNudgeCheckpoint({ version: 1, decision: { kind: "ignore", reason: "active_assessment_owns_event" } }),
    ).toEqual({ version: 2, kind: "assessment", mode: "active", outcome: "enqueued" });
    expect(parseNudgeCheckpoint({ version: 2, kind: "assessment", mode: "active", outcome: "superseded" }).kind).toBe(
      "assessment",
    );
    expect(
      parseNudgeCheckpoint({ version: 1, decision: { kind: "ignore", reason: "activity_superseded_or_nudge_unbound" } })
        .kind,
    ).toBe("skipped");
  });
  it("migrates native checkpoints and rejects unknown checkpoint formats", () => {
    const native = {
      version: 1,
      nudgeAgentId: "n",
      observedAt: 1,
      consecutive: 1,
      decision: { kind: "ignore", reason: "complete" },
    };
    expect(parseNudgeCheckpoint(native)).toEqual({ ...native, version: 2, kind: "native" });
    expect(() => parseNudgeCheckpoint({ version: 1, decision: { kind: "ignore", reason: "unknown" } })).toThrow();
  });
});
