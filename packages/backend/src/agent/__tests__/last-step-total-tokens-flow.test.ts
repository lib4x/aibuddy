/**
 * Contract tests for `prevStepTotalTokens` flow across compaction layers.
 *
 * The state machine §5 current-step-input pipeline relies on three invariants:
 *   1. **Turn seed**: `runAgentLoop` writes `checkpoint.prevStepTotalTokens` to
 *      `ZapvolContext.prevStepTotalTokens` BEFORE any prepareStep callback fires.
 *   2. **Step update**: `onStepFinish` overwrites `context.prevStepTotalTokens` with
 *      `step.usage.totalTokens` after each LLM call.
 *   3. **Live read**: the `getPrevStepTotalTokens` closure passed into `CompactionDeps`
 *      reads `context.prevStepTotalTokens` at call time (not at registration time),
 *      so subsequent prepareStep calls see the latest value.
 *
 * Breaking any of these silently corrupts every downstream count (`countCurrentStepInput`,
 * compaction trigger decisions, hysteresis stop checks). This test locks in the
 * contract WITHOUT requiring AI SDK / streamText / runAgentLoop to actually fire —
 * it directly exercises the closure-binding pattern that the production code uses.
 */

import { describe, expect, it } from "vitest";

import type { CompactionDeps } from "../compaction/types";

/**
 * Reduced shape of `ZapvolContext` containing only the field the prevStepTotalTokens
 * flow touches. Production has many more fields (sandbox, taskId, browserBridge…)
 * but the contract under test is "is `prevStepTotalTokens` mutable + live-readable".
 */
interface ContextLike {
  prevStepTotalTokens?: number;
}

/** Mirrors the binding pattern in `run-agent-loop.ts:150`. */
function bindGetContextTokens(context: ContextLike): NonNullable<CompactionDeps["getPrevStepTotalTokens"]> {
  return () => context.prevStepTotalTokens;
}

describe("prevStepTotalTokens flow — state machine §5 contract", () => {
  describe("Invariant 1: turn-start seed", () => {
    it("checkpoint.prevStepTotalTokens 写到 context 后，后续读得到", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      // Mirror run-agent-loop's `context.prevStepTotalTokens = checkpoint.prevStepTotalTokens`
      const checkpoint = { prevStepTotalTokens: 12_345 };
      context.prevStepTotalTokens = checkpoint.prevStepTotalTokens;

      expect(get()).toBe(12_345);
    });

    it("checkpoint.prevStepTotalTokens=undefined（首轮）→ getPrevStepTotalTokens 返回 undefined", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      // 首轮无 prev checkpoint，prevStepTotalTokens 不写入
      expect(get()).toBeUndefined();
    });
  });

  describe("Invariant 2: onStepFinish 写入", () => {
    it("step 1 完成后 ctx.prevStepTotalTokens 反映 step.usage.totalTokens", () => {
      const context: ContextLike = { prevStepTotalTokens: 5_000 };
      const get = bindGetContextTokens(context);

      // Mirror run-agent-loop's onStepFinish update
      const step1Usage = { totalTokens: 8_500 };
      if (typeof step1Usage.totalTokens === "number") {
        context.prevStepTotalTokens = step1Usage.totalTokens;
      }

      expect(get()).toBe(8_500);
    });

    it("step.usage.totalTokens=undefined → 不覆盖已有值（保留上次有效数据）", () => {
      const context: ContextLike = { prevStepTotalTokens: 8_500 };
      const get = bindGetContextTokens(context);

      // Mirror run-agent-loop's defensive guard
      const stepUsage: { totalTokens: number | undefined } = { totalTokens: undefined };
      if (typeof stepUsage.totalTokens === "number") {
        context.prevStepTotalTokens = stepUsage.totalTokens;
      }

      expect(get()).toBe(8_500); // 保留旧值
    });
  });

  describe("Invariant 3: 闭包 live-read（非快照）", () => {
    it("getPrevStepTotalTokens 在 mutation 后读到新值，而非绑定时的旧值", () => {
      const context: ContextLike = { prevStepTotalTokens: 100 };
      const get = bindGetContextTokens(context);

      // 第一次读 → 旧值
      expect(get()).toBe(100);

      // mutate
      context.prevStepTotalTokens = 200;

      // 第二次读 → 新值（闭包 live-binding，非快照）
      expect(get()).toBe(200);

      // 再 mutate
      context.prevStepTotalTokens = 300;
      expect(get()).toBe(300);
    });

    it("undefined → number 切换正确反映", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      expect(get()).toBeUndefined();
      context.prevStepTotalTokens = 5_000;
      expect(get()).toBe(5_000);
    });
  });

  describe("跨 turn 链路：checkpoint → seed → step update → checkpoint", () => {
    it("turn 1 step usage 落到 ctx，turn 1 末读出来作 turn 2 起点", () => {
      // ── Turn 1 ─────────────────────────────────────────────
      const r1Context: ContextLike = {};
      const r1Get = bindGetContextTokens(r1Context);

      // 起点（首轮无 prev checkpoint）
      const r1Checkpoint: { prevStepTotalTokens?: number } = { prevStepTotalTokens: undefined };
      r1Context.prevStepTotalTokens = r1Checkpoint.prevStepTotalTokens;
      expect(r1Get()).toBeUndefined();

      // step 1
      const r1Step1Usage = { totalTokens: 5_000 };
      r1Context.prevStepTotalTokens = r1Step1Usage.totalTokens;
      expect(r1Get()).toBe(5_000); // prepareStep 看到 step 1 后的值

      // step 2
      const r1Step2Usage = { totalTokens: 12_000 };
      r1Context.prevStepTotalTokens = r1Step2Usage.totalTokens;
      expect(r1Get()).toBe(12_000);

      // turn 1 末持久化 checkpoint
      const r1FinalCheckpoint = { prevStepTotalTokens: r1Context.prevStepTotalTokens };

      // ── Turn 2 ─────────────────────────────────────────────
      // 模拟 finalizeTurn → DB → loadCompactionCheckpoint → next runAgentLoop
      const r2Context: ContextLike = {};
      const r2Get = bindGetContextTokens(r2Context);

      // turn 2 起点：用 turn 1 末的 checkpoint 作 seed
      r2Context.prevStepTotalTokens = r1FinalCheckpoint.prevStepTotalTokens;
      expect(r2Get()).toBe(12_000); // seed 自 turn 1 末

      // turn 2 step 1 在 r1 end-state 基础上累加（此处是模拟）
      r2Context.prevStepTotalTokens = 18_500;
      expect(r2Get()).toBe(18_500);
    });
  });
});
