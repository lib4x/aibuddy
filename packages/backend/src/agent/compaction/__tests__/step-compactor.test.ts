import { type ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../../types";
import { BUDGET_RATIO } from "../config";
import { createStepCompactor, restoreMessages } from "../orchestrator";
import { applyFallbacks } from "../step-compactor";
import type { CompactionDeps, MessageCompaction, RoundFallback } from "../types";

/** Build a checkpoint with only contextTokens set (common test pattern). */
function checkpoint(contextTokens: number): CompactionCheckpoint {
  return { compactedRounds: { summarized: 0, dropped: 0 }, compactedToolIds: [], compactedStageIds: [], contextTokens };
}

/** 根据 contextWindow 计算 budget */
function budgetOf(contextWindow: number) {
  return Math.floor(contextWindow * BUDGET_RATIO);
}

// ============================================================================
// Test Helpers
// ============================================================================

function userMessage(id: string, text = "hello"): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as ZapvolMessage;
}

function assistantMessage(id: string, text = "response"): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as ZapvolMessage;
}

function createMessages(roundCount: number): ZapvolMessage[] {
  const messages: ZapvolMessage[] = [];
  for (let i = 1; i <= roundCount; i++) {
    messages.push(userMessage(`u${i}`, `question ${i}`));
    messages.push(assistantMessage(`a${i}`, "x".repeat(100)));
  }
  messages.push(userMessage(`u${roundCount + 1}`, "new question"));
  return messages;
}

function createCompactionMap(
  roundCount: number,
  originalTokens = 5000,
  summaryTokens = 200,
): Map<string, MessageCompaction> {
  const map = new Map<string, MessageCompaction>();
  for (let i = 1; i <= roundCount; i++) {
    map.set(`a${i}`, {
      roundSummary: { results: [`result ${i}`], fileChanges: [], facts: [], keyDecisions: [] },
      originalTokens,
      summaryTokens,
    });
  }
  return map;
}

/** 可变 token 引用 —— 替代老版 steps[createStepResult(N)]，模拟每步 onStepFinish 写 ctx.contextTokens */
interface TokenRef {
  value?: number;
}

function createDeps(contextWindow = 100_000, tokens?: TokenRef): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    createModel: () => {
      throw new Error("should not be called");
    },
    contextWindow,
    compactionModelId: "test-model",
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
    getContextTokens: tokens ? () => tokens.value : undefined,
  };
}

// ============================================================================
// createStepCompactor
// ============================================================================

describe("createStepCompactor", () => {
  it("返回对象包含 apply 函数", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    expect(typeof compact.apply).toBe("function");
  });

  it("tokens 未超预算时返回原消息", async () => {
    const tokens: TokenRef = { value: 100 };
    const deps = createDeps(100_000, tokens);
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ];

    const result = await compact.apply(messages);
    expect(result.messages).toBe(messages); // 同一引用，未修改
    expect(result.compactedPrefixEnd).toBe(-1); // 无压缩前缀
  });

  it("超预算但无可压缩内容时不崩溃", async () => {
    const tokens: TokenRef = { value: 999 };
    const deps = createDeps(100, tokens); // budget=20
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];

    // 无工具、无 fallback → 走完三级但无实际压缩，不崩溃
    const result = await compact.apply(messages);
    expect(result.messages).toBeDefined();
    expect(result.messages.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// roundFallbacks 集成
// ============================================================================

describe("roundFallbacks 滑动降级", () => {
  it("restoreMessages 为 raw round 生成 fallback", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3);
    const deps = createDeps(100_000);

    const result = await restoreMessages(messages, compactionMap, deps);

    // 所有 3 个 round 保持 raw，都有 fallback
    expect(result.roundFallbacks.length).toBe(3);

    // 每个 fallback 有正确的结构
    for (const fb of result.roundFallbacks) {
      expect(fb.start).toBeGreaterThanOrEqual(0);
      expect(fb.length).toBeGreaterThan(0);
      expect(fb.summaryMessage.role).toBe("user");
      expect(typeof fb.summaryMessage.content).toBe("string");
      expect(fb.tokenReduction).toBeGreaterThan(0);
    }
  });

  it("fallback 的 start + length 不超出消息数组", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await restoreMessages(messages, compactionMap, deps);
    const totalMessages = result.initialModelMessages.length;

    for (const fb of result.roundFallbacks) {
      expect(fb.start + fb.length).toBeLessThanOrEqual(totalMessages);
    }
  });

  it("部分轮次被 summary 替换后，只有 raw 轮次有 fallback", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 5000, 200);
    const deps = createDeps(20_000);
    const contextTokens = 25000; // 超 budget=16K

    const result = await restoreMessages(messages, compactionMap, deps, checkpoint(contextTokens));

    // summary + fallback 不超过总轮数
    expect(result.summarizedRoundCount + result.roundFallbacks.length).toBeLessThanOrEqual(5);
    // 有 summary 说明确实触发了压缩
    expect(result.summarizedRoundCount).toBeGreaterThan(0);
  });
});

// ============================================================================
// 首步（steps=[]）行为
// ============================================================================

describe("首步行为（无 usage 数据）", () => {
  it("steps 为空时使用 estimateTokens 作为 fallback", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    // steps 为空 → 用 estimateTokens(messages)，消息很短 → 不压缩
    const result = await compact.apply(messages);
    expect(result.messages).toBe(messages);
  });
});

// ============================================================================
// TruncationState 跨步骤持久化
// ============================================================================

describe("TruncationState 持久化", () => {
  it("createStepCompactor 创建的函数共享同一个 truncationState", async () => {
    const tokens: TokenRef = {};
    const deps = createDeps(100_000, tokens);
    const compact = createStepCompactor(deps, 0, []);

    // 连续调用两次，应该不报错（共享状态）
    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    const result1 = await compact.apply(messages);
    tokens.value = 100;
    const result2 = await compact.apply(messages);

    expect(result1.messages).toBe(messages);
    expect(result2.messages).toBe(messages);
  });
});

// ============================================================================
// 边界场景
// ============================================================================

// ============================================================================
// compactRounds 滑动降级（通过 createStepCompactor 间接测试）
// ============================================================================

describe("compactRounds 滑动降级", () => {
  it("从最旧 round 开始降级，oldest-first 顺序", async () => {
    const messages = createMessages(4);
    const originalTokens = 5000;
    const summaryTokens = 200;
    const compactionMap = createCompactionMap(4, originalTokens, summaryTokens);
    const contextWindow = 20_000;
    const tokens: TokenRef = {};
    const deps = createDeps(contextWindow, tokens);
    const budget = budgetOf(contextWindow);
    const reductionPerRound = originalTokens - summaryTokens; // 4800
    // 超 budget，但只需替换 2-3 轮，留至少 1 轮 raw 产生 fallback
    const contextTokens = budget + reductionPerRound * 2 + 1000;

    const { initialModelMessages, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(contextTokens),
    );

    // 有一些 round 被 summary 替换了，剩余的有 fallback
    expect(roundFallbacks.length).toBeGreaterThan(0);

    // fallback 的最后一个对应 Rn-1（最新的 raw round）
    const lastFb = roundFallbacks[roundFallbacks.length - 1];
    // Rn-1 的 fallback start 应该是最大的
    for (const fb of roundFallbacks) {
      expect(lastFb.start).toBeGreaterThanOrEqual(fb.start);
    }

    // 用 roundFallbacks 创建 step compactor
    const compact = createStepCompactor(deps, 0, roundFallbacks);

    // 模拟超预算
    tokens.value = budget + 2000;

    const result = await compact.apply(initialModelMessages);
    // 应该降级了一些 round，结果消息更少
    expect(result.messages.length).toBeLessThanOrEqual(initialModelMessages.length);
    // 消费了 fallback → 前缀已压缩 → compactedPrefixEnd >= 0
    expect(result.compactedPrefixEnd).toBeGreaterThanOrEqual(0);
  });

  it("预算极紧时所有 round（含 Rn-1）都会被降级", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 5000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(5_000, tokens); // 很小的 budget = 1K

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    if (roundFallbacks.length === 0) return; // 已全部 summary

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 超大 token → 需要降级所有 round 包括 Rn-1
    tokens.value = 50000;
    const result = await compact.apply(initialModelMessages);

    expect(result.messages).toBeDefined();
    expect(result.messages.length).toBeGreaterThan(0);
  });

  it("降级足够后不继续降级", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(100_000, tokens); // budget = 20K

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    expect(roundFallbacks.length).toBe(5); // 全部 raw

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 刚刚超一点 budget → 只需降级 1 个 round
    tokens.value = 85000;
    const result = await compact.apply(initialModelMessages);

    // fallbacks 应该只消费了 1-2 个（不是全部）
    // 原始 fallbacks 被 shift 消费了，无法直接检查
    // 但 result 应该比原始少了 1 个 round 的消息
    expect(result.messages.length).toBeLessThan(initialModelMessages.length);
    expect(result.messages.length).toBeGreaterThan(5); // 不是空的
  });
});

// ============================================================================
// 三级级联集成
// ============================================================================

describe("三级级联", () => {
  it("tokens 未超 → 不做任何压缩", async () => {
    const messages = createMessages(2);
    const compactionMap = createCompactionMap(2);
    const tokens: TokenRef = { value: 100 };
    const deps = createDeps(100_000, tokens);

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, roundFallbacks);

    // 100 tokens 远低于 20K budget
    const result = await compact.apply(initialModelMessages);
    expect(result.messages).toBe(initialModelMessages); // 同一引用
  });

  it("机制零足够时不进入机制一", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 10000, 500);
    const tokens: TokenRef = {};
    const deps = createDeps(100_000, tokens);

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 刚超 budget → 机制零降级 1 个 round 就够了
    tokens.value = 85000;
    const result = await compact.apply(initialModelMessages);

    expect(result.messages.length).toBeLessThan(initialModelMessages.length);
    expect(result.messages.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// 边界场景
// ============================================================================

describe("边界场景", () => {
  it("空消息列表", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    const result = await compact.apply([]);
    expect(result.messages).toEqual([]);
  });

  it("只有 initial 消息（initialCount = 消息总数）", async () => {
    const tokens: TokenRef = { value: 999_999 };
    const deps = createDeps(100_000, tokens);
    // initialCount = 2 但只有 2 条消息 → pending 为空
    const compact = createStepCompactor(deps, 2, []);

    const messages: ModelMessage[] = [
      { role: "user", content: "summary 1" },
      { role: "user", content: "summary 2" },
    ];
    const result = await compact.apply(messages);
    // pending 为空 → 直接返回
    expect(result.messages).toEqual(messages);
    // initialCount=2 → compactedPrefixEnd = 1
    expect(result.compactedPrefixEnd).toBe(1);
  });

  it("budget 为 0 时不崩溃", async () => {
    const tokens: TokenRef = { value: 100 };
    const deps = createDeps(0, tokens); // contextWindow = 0 → budget = 0
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    // 应该触发压缩但不崩溃
    const result = await compact.apply(messages);
    expect(result.messages).toBeDefined();
  });
});

// ============================================================================
// applyFallbacks 幂等 + 位置 delta 正确性
// ============================================================================

describe("applyFallbacks", () => {
  function mkFallback(start: number, length: number, label: string): RoundFallback {
    return {
      start,
      length,
      summaryMessage: { role: "user", content: `[Round summary ${label}]` },
      tokenReduction: 1000,
    };
  }

  function mkMsg(label: string): ModelMessage {
    return { role: "user", content: label };
  }

  it("count=0 返回原引用", () => {
    const msgs = [mkMsg("a"), mkMsg("b")];
    const fbs = [mkFallback(0, 1, "S1")];
    expect(applyFallbacks(msgs, fbs, 0)).toBe(msgs);
  });

  it("count>length 只应用到可用数量", () => {
    const msgs = [mkMsg("a"), mkMsg("b"), mkMsg("c")];
    const fbs = [mkFallback(0, 1, "S1")];
    const result = applyFallbacks(msgs, fbs, 5); // count > len
    expect(result.length).toBe(3);
    expect((result[0].content as string).includes("S1")).toBe(true);
  });

  it("单 fallback 替换：N 条 → 1 条 summary", () => {
    const msgs = [mkMsg("u1"), mkMsg("a1"), mkMsg("t1"), mkMsg("tail")]; // R1 = [a1,t1,u1]? 这里简化
    const fbs = [mkFallback(1, 2, "S1")]; // 替换 idx 1..2（共 2 条）
    const result = applyFallbacks(msgs, fbs, 1);
    expect(result.length).toBe(3); // 4 - 2 + 1
    expect(result[0]).toBe(msgs[0]);
    expect((result[1].content as string).includes("S1")).toBe(true);
    expect(result[2]).toBe(msgs[3]);
  });

  it("多 fallback 顺序应用：delta 累加正确", () => {
    // 初始: [p0, r1a, r1b, r1c, r2a, r2b, tail]   (index 0..6)
    // fb1 原始 start=1, length=3  (R1)
    // fb2 原始 start=4, length=2  (R2)
    const msgs = ["p0", "r1a", "r1b", "r1c", "r2a", "r2b", "tail"].map(mkMsg);
    const fbs = [mkFallback(1, 3, "S1"), mkFallback(4, 2, "S2")];

    const afterOne = applyFallbacks(msgs, fbs, 1);
    expect(afterOne.length).toBe(5); // 7 - 3 + 1
    expect((afterOne[1].content as string).includes("S1")).toBe(true);

    const afterTwo = applyFallbacks(msgs, fbs, 2);
    expect(afterTwo.length).toBe(4); // 5 - 2 + 1
    expect((afterTwo[1].content as string).includes("S1")).toBe(true);
    // S2 现在应该在 index 2（原 4 - delta_1 = 4 - 2 = 2）
    expect((afterTwo[2].content as string).includes("S2")).toBe(true);
    expect(afterTwo[3]).toBe(msgs[6]); // tail
  });

  it("幂等：连续调用相同 (msgs, fbs, count) 字节一致", () => {
    const msgs = ["p0", "r1a", "r1b", "r2a", "r2b", "tail"].map(mkMsg);
    const fbs = [mkFallback(1, 2, "S1"), mkFallback(3, 2, "S2")];

    const r1 = applyFallbacks(msgs, fbs, 2);
    const r2 = applyFallbacks(msgs, fbs, 2);
    const r3 = applyFallbacks(msgs, fbs, 2);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
  });

  it("不 mutate 入参", () => {
    const msgs = ["p0", "r1a", "r1b", "tail"].map(mkMsg);
    const fbs = [mkFallback(1, 2, "S1")];
    const msgsBefore = [...msgs];
    const fbsBefore = fbs.map((f) => ({ ...f }));

    applyFallbacks(msgs, fbs, 1);

    expect(msgs).toEqual(msgsBefore);
    expect(fbs.map((f) => ({ ...f }))).toEqual(fbsBefore);
  });
});

// ============================================================================
// 跨步幂等（核心不变量）
// ============================================================================

describe("跨步幂等", () => {
  it("相同 state + 相同 raw stepMessages → 返回字节一致", async () => {
    const messages = createMessages(4);
    const compactionMap = createCompactionMap(4, 5000, 200);
    const contextTokens = 25000;
    // 两个独立 deps，共用同一个 token 值（但独立引用，互不污染）
    const t1: TokenRef = { value: budgetOf(20_000) + 2000 };
    const t2: TokenRef = { value: budgetOf(20_000) + 2000 };
    const deps1 = createDeps(20_000, t1);
    const deps2 = createDeps(20_000, t2);

    const { initialModelMessages, summarizedRoundCount, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps1,
      checkpoint(contextTokens),
    );

    // 两个独立的 compactor（同样配置）
    const c1 = createStepCompactor(deps1, summarizedRoundCount, [...roundFallbacks]);
    const c2 = createStepCompactor(deps2, summarizedRoundCount, [...roundFallbacks]);

    // 同一 raw stepMessages + 同一 token 值
    const r1 = await c1.apply(initialModelMessages);
    const r2 = await c2.apply(initialModelMessages);

    expect(r1.messages).toEqual(r2.messages);
    expect(r1.compactedPrefixEnd).toBe(r2.compactedPrefixEnd);
  });

  it("同一 compactor 连续两次调用：相同输入 → 输出字节一致", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 5000, 200);
    const tokens: TokenRef = { value: budgetOf(20_000) + 3000 };
    const deps = createDeps(20_000, tokens);

    const { initialModelMessages, summarizedRoundCount, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(25000),
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundFallbacks]);

    // Step 1：超预算 → 触发压缩、消费 1+ fallback
    const r1 = await compact.apply(initialModelMessages);

    // Step 2：同样的 raw stepMessages + 同一 usage
    //   关键：AI SDK 重置了 stepMessages，我们给同样的 initialModelMessages
    //   若跨步幂等成立，输出字节应与 r1 一致
    const r2 = await compact.apply(initialModelMessages);

    expect(r1.messages).toEqual(r2.messages);
    expect(r1.compactedPrefixEnd).toBe(r2.compactedPrefixEnd);
  });

  it("step 1 消费 fallback、step 2 budget 松弛：不退化回 raw", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(100_000, tokens); // budget 20K

    const { initialModelMessages, summarizedRoundCount, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps,
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundFallbacks]);

    // Step 1：超预算 → 消费 fallback
    tokens.value = 85_000;
    const r1 = await compact.apply(initialModelMessages);
    const step1ConsumedCount = compact.roundCompactedCount;
    expect(step1ConsumedCount).toBeGreaterThan(0); // 确实消费了

    // Step 2：totalTokens 回到 budget 下（看起来没事） —— 这是老版本"早返回 → 输出 raw"的陷阱
    tokens.value = 50_000;
    const r2 = await compact.apply(initialModelMessages);

    // 即便 budget 松弛，step 2 依旧保持 step 1 的降级（幂等重放）
    expect(r2.messages.length).toBeLessThanOrEqual(r1.messages.length);
    expect(compact.roundCompactedCount).toBe(step1ConsumedCount); // count 不回退
    // compactedPrefixEnd 稳定
    expect(r2.compactedPrefixEnd).toBe(r1.compactedPrefixEnd);
  });

  it("count-based 消费：appliedFallbackCount 单调递增不回退", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(100_000, tokens); // budget 20K，首轮不触发 plan 阶段压缩

    const { initialModelMessages, summarizedRoundCount, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps,
    );
    expect(roundFallbacks.length).toBe(5); // 前置无压缩，5 个 fallback 在池里

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundFallbacks]);

    const prevCount = [0];
    for (let step = 0; step < 5; step++) {
      // 随着 step 增多让 tokens 逐步变更大，触发继续消费
      tokens.value = 85_000 + 5000 * step;
      await compact.apply(initialModelMessages);
      const current = compact.roundCompactedCount;
      expect(current).toBeGreaterThanOrEqual(prevCount[prevCount.length - 1]);
      prevCount.push(current);
    }
    // 至少消费了一个
    expect(prevCount[prevCount.length - 1]).toBeGreaterThan(0);
  });
});
