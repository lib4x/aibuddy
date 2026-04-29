import { describe, expect, it } from "vitest";

import { computeBudget, targetFromBudget, W_SYSTEM_DEFAULT, W_TOOLS_DEFAULT } from "../budget";
import { BUDGET_RATIO, HYSTERESIS_TARGET_RATIO, W_OUTPUT } from "../config";
import type { CompactionDeps } from "../types";

const dummyDeps = (contextWindow: number): CompactionDeps => ({ contextWindow }) as CompactionDeps;

describe("computeBudget — 三元核心 + hysteresis target", () => {
  it("默认 W_system / W_tools：W_eff = contextWindow - 10K - 5K - 8K", () => {
    const ctx = computeBudget(dummyDeps(200_000));
    // W_eff = 200000 - 10000 - 5000 - 8000 = 177000
    expect(ctx.wEff).toBe(177_000);
    // budget = 177000 × 0.2 = 35400
    expect(ctx.budget).toBe(35_400);
    // target = 35400 × 0.85 = 30090
    expect(ctx.target).toBe(30_090);
  });

  it("自定义 W_system / W_tools 通过 opts 注入", () => {
    const ctx = computeBudget(dummyDeps(200_000), { wSystem: 12_000, wTools: 8_000 });
    // W_eff = 200000 - 12000 - 8000 - 8000 = 172000
    expect(ctx.wEff).toBe(172_000);
    expect(ctx.budget).toBe(Math.floor(172_000 * BUDGET_RATIO));
    expect(ctx.target).toBe(Math.floor(ctx.budget * HYSTERESIS_TARGET_RATIO));
  });

  it("1M contextWindow：算式整体放大", () => {
    const ctx = computeBudget(dummyDeps(1_000_000));
    expect(ctx.wEff).toBe(1_000_000 - W_SYSTEM_DEFAULT - W_TOOLS_DEFAULT - W_OUTPUT);
    expect(ctx.budget).toBe(Math.floor(ctx.wEff * BUDGET_RATIO));
    expect(ctx.target).toBeLessThan(ctx.budget); // target 严格小于 budget（hysteresis）
  });

  it("target / budget 比值等于 HYSTERESIS_TARGET_RATIO（floor 误差 ≤ 1）", () => {
    const ctx = computeBudget(dummyDeps(500_000));
    const ratio = ctx.target / ctx.budget;
    expect(Math.abs(ratio - HYSTERESIS_TARGET_RATIO)).toBeLessThan(0.001);
  });

  it("contextWindow 极小（< W_overhead）：W_eff 可能为负（生产场景不应出现）", () => {
    const ctx = computeBudget(dummyDeps(10_000));
    // 10K - 23K = -13K
    expect(ctx.wEff).toBeLessThan(0);
    // 此时 budget 也为负——调用方应保证 contextWindow >> 23K
    expect(ctx.budget).toBeLessThan(0);
  });
});

describe("targetFromBudget — 派生 helper", () => {
  it("精确计算 target = floor(budget × HYSTERESIS_TARGET_RATIO)", () => {
    expect(targetFromBudget(100_000)).toBe(Math.floor(100_000 * HYSTERESIS_TARGET_RATIO));
    expect(targetFromBudget(35_400)).toBe(Math.floor(35_400 * HYSTERESIS_TARGET_RATIO));
  });

  it("0 budget → 0 target", () => {
    expect(targetFromBudget(0)).toBe(0);
  });

  it("与 computeBudget 输出一致", () => {
    const ctx = computeBudget(dummyDeps(200_000));
    expect(targetFromBudget(ctx.budget)).toBe(ctx.target);
  });
});
