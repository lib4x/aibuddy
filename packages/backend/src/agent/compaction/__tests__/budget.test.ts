import { describe, expect, it } from "vitest";

import { computeBudget, W_SYSTEM_DEFAULT, W_TOOLS_DEFAULT } from "../budget";
import { MAX_POST_PRECOMPACT_TOOL_TOKENS, MIN_STEPS_BETWEEN_TRIGGERS, W_OUTPUT } from "../config";
import type { CompactionDeps } from "../types";

const dummyDeps = (contextWindow: number): CompactionDeps => ({ contextWindow }) as CompactionDeps;

const BUFFER = MIN_STEPS_BETWEEN_TRIGGERS * MAX_POST_PRECOMPACT_TOOL_TOKENS;

describe("computeBudget — BUFFER 显式语义 + hysteresis", () => {
  it("默认 W_system / W_tools：W_eff = contextWindow - 10K - 5K - 8K", () => {
    const ctx = computeBudget(dummyDeps(200_000));
    // W_eff = 200000 - 10000 - 5000 - 8000 = 177000
    expect(ctx.wEff).toBe(177_000);
    expect(ctx.buffer).toBe(BUFFER);
    // trigger = wEff - BUFFER
    expect(ctx.trigger).toBe(177_000 - BUFFER);
    // stop = trigger - BUFFER
    expect(ctx.stop).toBe(ctx.trigger - BUFFER);
  });

  it("自定义 W_system / W_tools 通过 opts 注入", () => {
    const ctx = computeBudget(dummyDeps(200_000), { wSystem: 12_000, wTools: 8_000 });
    // W_eff = 200000 - 12000 - 8000 - 8000 = 172000
    expect(ctx.wEff).toBe(172_000);
    expect(ctx.trigger).toBe(172_000 - BUFFER);
    expect(ctx.stop).toBe(ctx.trigger - BUFFER);
  });

  it("1M contextWindow：算式整体放大", () => {
    const ctx = computeBudget(dummyDeps(1_000_000));
    expect(ctx.wEff).toBe(1_000_000 - W_SYSTEM_DEFAULT - W_TOOLS_DEFAULT - W_OUTPUT);
    expect(ctx.trigger).toBe(ctx.wEff - BUFFER);
    expect(ctx.stop).toBeLessThan(ctx.trigger); // stop 严格小于 trigger（hysteresis）
  });

  it("trigger - stop 恒等于 BUFFER（hysteresis buffer 不随窗口变化）", () => {
    const small = computeBudget(dummyDeps(200_000));
    const large = computeBudget(dummyDeps(1_000_000));
    expect(small.trigger - small.stop).toBe(BUFFER);
    expect(large.trigger - large.stop).toBe(BUFFER);
  });

  it("contextWindow 极小（< 2 × BUFFER + W_overhead）：trigger / stop 被 clamp 到 0", () => {
    const ctx = computeBudget(dummyDeps(10_000));
    // 10K - 23K = -13K → wEff 负
    expect(ctx.wEff).toBeLessThan(0);
    // trigger / stop 通过 Math.max(0, ...) 钳到 0
    expect(ctx.trigger).toBe(0);
    expect(ctx.stop).toBe(0);
  });
});
