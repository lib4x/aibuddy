import { describe, expect, it } from "vitest";

import { computeBudgetPolicy } from "../../budget";
import {
  COMPACTION_STOP_RATIO,
  COMPACTION_TRIGGER_RATIO,
  INSTRUCTIONS_TOKENS_DEFAULT,
  OUTPUT_RESERVED_TOKENS,
  TOOLS_TOKENS_DEFAULT,
} from "../../config";
import type { CompactionDeps } from "../../types";

const dummyDeps = (contextWindow: number): CompactionDeps => ({ contextWindow }) as CompactionDeps;

describe("computeBudget — ratio 阈值 + hysteresis", () => {
  it("默认 instructionsTokens / toolsTokens:W_eff = contextWindow - 10K - 5K - 8K", () => {
    const ctx = computeBudgetPolicy(dummyDeps(200_000));
    // W_eff = 200000 - 10000 - 5000 - 8000 = 177000
    expect(ctx.wEff).toBe(177_000);
    // trigger / stop 都是 wEff 的比例
    expect(ctx.trigger).toBe(Math.floor(177_000 * COMPACTION_TRIGGER_RATIO));
    expect(ctx.stop).toBe(Math.floor(177_000 * COMPACTION_STOP_RATIO));
    // buffer 是派生的死区宽度
    expect(ctx.buffer).toBe(ctx.trigger - ctx.stop);
  });

  it("自定义 instructionsTokens / toolsTokens 通过 opts 注入", () => {
    const ctx = computeBudgetPolicy(dummyDeps(200_000), { instructionsTokens: 12_000, toolsTokens: 8_000 });
    // W_eff = 200000 - 12000 - 8000 - 8000 = 172000
    expect(ctx.wEff).toBe(172_000);
    expect(ctx.trigger).toBe(Math.floor(172_000 * COMPACTION_TRIGGER_RATIO));
    expect(ctx.stop).toBe(Math.floor(172_000 * COMPACTION_STOP_RATIO));
  });

  it("1M contextWindow:算式整体放大", () => {
    const ctx = computeBudgetPolicy(dummyDeps(1_000_000));
    const wEff = 1_000_000 - INSTRUCTIONS_TOKENS_DEFAULT - TOOLS_TOKENS_DEFAULT - OUTPUT_RESERVED_TOKENS;
    expect(ctx.wEff).toBe(wEff);
    expect(ctx.trigger).toBe(Math.floor(wEff * COMPACTION_TRIGGER_RATIO));
    expect(ctx.stop).toBeLessThan(ctx.trigger); // stop 严格小于 trigger（hysteresis）
  });

  it("死区 (trigger − stop) 随窗口按比例缩放（不再是固定 buffer,小窗口也不会被钳到 0）", () => {
    const small = computeBudgetPolicy(dummyDeps(200_000));
    const large = computeBudgetPolicy(dummyDeps(1_000_000));
    // 两档都保持 stop < trigger
    expect(small.stop).toBeLessThan(small.trigger);
    expect(large.stop).toBeLessThan(large.trigger);
    // 大窗口死区更宽（比例缩放,而非常量 buffer）
    expect(large.buffer).toBeGreaterThan(small.buffer);
    // buffer 恒为 trigger − stop
    expect(small.buffer).toBe(small.trigger - small.stop);
  });

  it("contextWindow 极小（W_overhead 超过窗口）:wEff 负 → trigger / stop 钳到 0", () => {
    const ctx = computeBudgetPolicy(dummyDeps(10_000));
    // 10K - (10K + 5K + 8K) = -13K → wEff 负
    expect(ctx.wEff).toBeLessThan(0);
    // trigger / stop 通过 Math.max(0, ...) 钳到 0
    expect(ctx.trigger).toBe(0);
    expect(ctx.stop).toBe(0);
  });
});
