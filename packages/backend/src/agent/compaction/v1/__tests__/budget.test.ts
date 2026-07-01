import { describe, expect, it } from "vitest";

import { computeBudgetPolicy } from "../../budget";
import {
  OUTPUT_RESERVED_TOKENS,
  POST_PRECOMPACT_TOOL_CAP,
  STEP_BUFFER_COUNT,
  INSTRUCTIONS_TOKENS_DEFAULT,
  TOOLS_TOKENS_DEFAULT,
} from "../../config";
import type { CompactionDeps } from "../../types";

const dummyDeps = (contextWindow: number): CompactionDeps => ({ contextWindow }) as CompactionDeps;

const BUFFER = STEP_BUFFER_COUNT * POST_PRECOMPACT_TOOL_CAP;

describe("computeBudget — BUFFER 显式语义 + hysteresis", () => {
  it("默认 instructionsTokens / toolsTokens:W_eff = contextWindow - 10K - 5K - 8K", () => {
    const ctx = computeBudgetPolicy(dummyDeps(200_000));
    // W_eff = 200000 - 10000 - 5000 - 8000 = 177000
    expect(ctx.wEff).toBe(177_000);
    expect(ctx.buffer).toBe(BUFFER);
    // trigger = wEff - BUFFER
    expect(ctx.trigger).toBe(177_000 - BUFFER);
    // stop = trigger - BUFFER
    expect(ctx.stop).toBe(ctx.trigger - BUFFER);
  });

  it("自定义 instructionsTokens / toolsTokens 通过 opts 注入", () => {
    const ctx = computeBudgetPolicy(dummyDeps(200_000), { instructionsTokens: 12_000, toolsTokens: 8_000 });
    // W_eff = 200000 - 12000 - 8000 - 8000 = 172000
    expect(ctx.wEff).toBe(172_000);
    expect(ctx.trigger).toBe(172_000 - BUFFER);
    expect(ctx.stop).toBe(ctx.trigger - BUFFER);
  });

  it("1M contextWindow:算式整体放大", () => {
    const ctx = computeBudgetPolicy(dummyDeps(1_000_000));
    expect(ctx.wEff).toBe(1_000_000 - INSTRUCTIONS_TOKENS_DEFAULT - TOOLS_TOKENS_DEFAULT - OUTPUT_RESERVED_TOKENS);
    expect(ctx.trigger).toBe(ctx.wEff - BUFFER);
    expect(ctx.stop).toBeLessThan(ctx.trigger); // stop 严格小于 trigger（hysteresis）
  });

  it("trigger - stop 恒等于 BUFFER（hysteresis buffer 不随窗口变化）", () => {
    const small = computeBudgetPolicy(dummyDeps(200_000));
    const large = computeBudgetPolicy(dummyDeps(1_000_000));
    expect(small.trigger - small.stop).toBe(BUFFER);
    expect(large.trigger - large.stop).toBe(BUFFER);
  });

  it("contextWindow 极小（< 2 × BUFFER + W_overhead）:trigger / stop 被 clamp 到 0", () => {
    const ctx = computeBudgetPolicy(dummyDeps(10_000));
    // 10K - 23K = -13K → wEff 负
    expect(ctx.wEff).toBeLessThan(0);
    // trigger / stop 通过 Math.max(0, ...) 钳到 0
    expect(ctx.trigger).toBe(0);
    expect(ctx.stop).toBe(0);
  });
});
