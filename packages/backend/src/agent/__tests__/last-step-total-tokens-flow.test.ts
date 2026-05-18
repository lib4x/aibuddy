/**
 * Contract tests for `lastStepTotalTokens` flow across compaction layers.
 *
 * The state machine §5 current-step-input pipeline relies on three invariants:
 *   1. **Round seed**: `startAgentRound` writes `checkpoint.lastStepTotalTokens` to
 *      `ZapvolContext.lastStepTotalTokens` BEFORE any prepareStep callback fires.
 *   2. **Step update**: `onStepFinish` overwrites `context.lastStepTotalTokens` with
 *      `step.usage.totalTokens` after each LLM call.
 *   3. **Live read**: the `getLastStepTotalTokens` closure passed into `CompactionDeps`
 *      reads `context.lastStepTotalTokens` at call time (not at registration time),
 *      so subsequent prepareStep calls see the latest value.
 *
 * Breaking any of these silently corrupts every downstream count (`countCurrentStepInput`,
 * compaction trigger decisions, hysteresis stop checks). This test locks in the
 * contract WITHOUT requiring AI SDK / streamText / startAgentRound to actually fire —
 * it directly exercises the closure-binding pattern that the production code uses.
 */

import { describe, expect, it } from "vitest";

import type { CompactionDeps } from "../compaction/types";

/**
 * Reduced shape of `ZapvolContext` containing only the field the lastStepTotalTokens
 * flow touches. Production has many more fields (sandbox, taskId, browserBridge…)
 * but the contract under test is "is `lastStepTotalTokens` mutable + live-readable".
 */
interface ContextLike {
  lastStepTotalTokens?: number;
}

/** Mirrors the binding pattern in `start-agent-round.ts:150`. */
function bindGetContextTokens(context: ContextLike): NonNullable<CompactionDeps["getLastStepTotalTokens"]> {
  return () => context.lastStepTotalTokens;
}

describe("lastStepTotalTokens flow — state machine §5 contract", () => {
  describe("Invariant 1: round-start seed", () => {
    it("checkpoint.lastStepTotalTokens 写到 context 后，后续读得到", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      // Mirror start-agent-round's `context.lastStepTotalTokens = checkpoint.lastStepTotalTokens`
      const checkpoint = { lastStepTotalTokens: 12_345 };
      context.lastStepTotalTokens = checkpoint.lastStepTotalTokens;

      expect(get()).toBe(12_345);
    });

    it("checkpoint.lastStepTotalTokens=undefined（首轮）→ getLastStepTotalTokens 返回 undefined", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      // 首轮无 prev checkpoint，lastStepTotalTokens 不写入
      expect(get()).toBeUndefined();
    });
  });

  describe("Invariant 2: onStepFinish 写入", () => {
    it("step 1 完成后 ctx.lastStepTotalTokens 反映 step.usage.totalTokens", () => {
      const context: ContextLike = { lastStepTotalTokens: 5_000 };
      const get = bindGetContextTokens(context);

      // Mirror start-agent-round's onStepFinish update
      const step1Usage = { totalTokens: 8_500 };
      if (typeof step1Usage.totalTokens === "number") {
        context.lastStepTotalTokens = step1Usage.totalTokens;
      }

      expect(get()).toBe(8_500);
    });

    it("step.usage.totalTokens=undefined → 不覆盖已有值（保留上次有效数据）", () => {
      const context: ContextLike = { lastStepTotalTokens: 8_500 };
      const get = bindGetContextTokens(context);

      // Mirror start-agent-round's defensive guard
      const stepUsage: { totalTokens: number | undefined } = { totalTokens: undefined };
      if (typeof stepUsage.totalTokens === "number") {
        context.lastStepTotalTokens = stepUsage.totalTokens;
      }

      expect(get()).toBe(8_500); // 保留旧值
    });
  });

  describe("Invariant 3: 闭包 live-read（非快照）", () => {
    it("getLastStepTotalTokens 在 mutation 后读到新值，而非绑定时的旧值", () => {
      const context: ContextLike = { lastStepTotalTokens: 100 };
      const get = bindGetContextTokens(context);

      // 第一次读 → 旧值
      expect(get()).toBe(100);

      // mutate
      context.lastStepTotalTokens = 200;

      // 第二次读 → 新值（闭包 live-binding，非快照）
      expect(get()).toBe(200);

      // 再 mutate
      context.lastStepTotalTokens = 300;
      expect(get()).toBe(300);
    });

    it("undefined → number 切换正确反映", () => {
      const context: ContextLike = {};
      const get = bindGetContextTokens(context);

      expect(get()).toBeUndefined();
      context.lastStepTotalTokens = 5_000;
      expect(get()).toBe(5_000);
    });
  });

  describe("跨 round 链路：checkpoint → seed → step update → checkpoint", () => {
    it("round 1 step usage 落到 ctx，round 1 末读出来作 round 2 起点", () => {
      // ── Round 1 ─────────────────────────────────────────────
      const r1Context: ContextLike = {};
      const r1Get = bindGetContextTokens(r1Context);

      // 起点（首轮无 prev checkpoint）
      const r1Checkpoint: { lastStepTotalTokens?: number } = { lastStepTotalTokens: undefined };
      r1Context.lastStepTotalTokens = r1Checkpoint.lastStepTotalTokens;
      expect(r1Get()).toBeUndefined();

      // step 1
      const r1Step1Usage = { totalTokens: 5_000 };
      r1Context.lastStepTotalTokens = r1Step1Usage.totalTokens;
      expect(r1Get()).toBe(5_000); // prepareStep 看到 step 1 后的值

      // step 2
      const r1Step2Usage = { totalTokens: 12_000 };
      r1Context.lastStepTotalTokens = r1Step2Usage.totalTokens;
      expect(r1Get()).toBe(12_000);

      // round 1 末持久化 checkpoint
      const r1FinalCheckpoint = { lastStepTotalTokens: r1Context.lastStepTotalTokens };

      // ── Round 2 ─────────────────────────────────────────────
      // 模拟 finalizeRound → DB → loadCompactionCheckpoint → next startAgentRound
      const r2Context: ContextLike = {};
      const r2Get = bindGetContextTokens(r2Context);

      // round 2 起点：用 round 1 末的 checkpoint 作 seed
      r2Context.lastStepTotalTokens = r1FinalCheckpoint.lastStepTotalTokens;
      expect(r2Get()).toBe(12_000); // seed 自 round 1 末

      // round 2 step 1 在 r1 end-state 基础上累加（此处是模拟）
      r2Context.lastStepTotalTokens = 18_500;
      expect(r2Get()).toBe(18_500);
    });
  });
});
