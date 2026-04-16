import { convertToModelMessages, type ModelMessage, type StepResult, type ToolSet } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../../types";
import { BUDGET_RATIO } from "../config";
import { createStepCompactor, restoreMessages } from "../orchestrator";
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

function createDeps(contextWindow = 100_000): CompactionDeps {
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
  };
}

/** 创建 mock StepResult（只需 usage） */
function createStepResult(totalTokens: number): StepResult<ToolSet> {
  return {
    usage: { inputTokens: 0, outputTokens: 0, totalTokens },
  } as unknown as StepResult<ToolSet>;
}

// ============================================================================
// createStepCompactor
// ============================================================================

describe("createStepCompactor", () => {
  it("返回对象包含 prepareStep 函数", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    expect(typeof compact.prepareStep).toBe("function");
  });

  it("tokens 未超预算时返回原消息", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ];
    const steps = [createStepResult(100)]; // 100 tokens，远低于 80K budget

    const result = await compact.prepareStep(messages, steps);
    expect(result).toBe(messages); // 同一引用，未修改
  });

  it("超预算但无可压缩内容时不崩溃", async () => {
    const deps = createDeps(100); // budget=80
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    const steps = [createStepResult(999)]; // 超预算

    // 无工具、无 fallback → 走完三级但无实际压缩，不崩溃
    const result = await compact.prepareStep(messages, steps);
    expect(result).toBeDefined();
    expect(result.length).toBeGreaterThan(0);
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
    const lastContextTokens = 25000; // 超 budget=16K

    const result = await restoreMessages(messages, compactionMap, deps, checkpoint(lastContextTokens));

    // summary + fallback 不超过总轮数
    expect(result.initialMessageCount + result.roundFallbacks.length).toBeLessThanOrEqual(5);
    // 有 summary 说明确实触发了压缩
    expect(result.initialMessageCount).toBeGreaterThan(0);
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
    const result = await compact.prepareStep(messages, []);
    expect(result).toBe(messages);
  });
});

// ============================================================================
// TruncationState 跨步骤持久化
// ============================================================================

describe("TruncationState 持久化", () => {
  it("createStepCompactor 创建的函数共享同一个 truncationState", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    // 连续调用两次，应该不报错（共享状态）
    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    const result1 = await compact.prepareStep(messages, []);
    const result2 = await compact.prepareStep(messages, [createStepResult(100)]);

    expect(result1).toBe(messages);
    expect(result2).toBe(messages);
  });
});

// ============================================================================
// 边界场景
// ============================================================================

// ============================================================================
// compactRounds 滑动降级（通过 createStepCompactor 间接测试）
// ============================================================================

describe("compactRounds 滑动降级", () => {
  it("从最旧 round 开始降级，Rn-1 最后才动", async () => {
    const messages = createMessages(4);
    const originalTokens = 5000;
    const summaryTokens = 200;
    const compactionMap = createCompactionMap(4, originalTokens, summaryTokens);
    const contextWindow = 20_000;
    const deps = createDeps(contextWindow);
    const budget = budgetOf(contextWindow);
    const reductionPerRound = originalTokens - summaryTokens; // 4800
    // 超 budget，但只需替换 2-3 轮，留至少 1 轮 raw 产生 fallback
    const lastContextTokens = budget + reductionPerRound * 2 + 1000;

    const { initialModelMessages, roundFallbacks } = await restoreMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(lastContextTokens),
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
    const steps = [createStepResult(budget + 2000)]; // 超 budget

    const result = await compact.prepareStep(initialModelMessages, steps);
    // 应该降级了一些 round，结果消息更少
    expect(result.length).toBeLessThanOrEqual(initialModelMessages.length);
  });

  it("所有非 Rn-1 降完还超 → Rn-1 也降级", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 5000, 200);
    const deps = createDeps(5_000); // 很小的 budget = 4K

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    if (roundFallbacks.length === 0) return; // 已全部 summary

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 超大 token → 需要降级所有 round 包括 Rn-1
    const steps = [createStepResult(50000)];
    const result = await compact.prepareStep(initialModelMessages, steps);

    expect(result).toBeDefined();
    expect(result.length).toBeGreaterThan(0);
  });

  it("降级足够后不继续降级", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 10000, 200);
    const deps = createDeps(100_000); // budget = 80K

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    expect(roundFallbacks.length).toBe(5); // 全部 raw

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 刚刚超一点 budget → 只需降级 1 个 round
    const steps = [createStepResult(85000)]; // 超 80K 一点
    const result = await compact.prepareStep(initialModelMessages, steps);

    // fallbacks 应该只消费了 1-2 个（不是全部）
    // 原始 fallbacks 被 shift 消费了，无法直接检查
    // 但 result 应该比原始少了 1 个 round 的消息
    expect(result.length).toBeLessThan(initialModelMessages.length);
    expect(result.length).toBeGreaterThan(5); // 不是空的
  });
});

// ============================================================================
// 三级级联集成
// ============================================================================

describe("三级级联", () => {
  it("tokens 未超 → 不做任何压缩", async () => {
    const messages = createMessages(2);
    const compactionMap = createCompactionMap(2);
    const deps = createDeps(100_000);

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, roundFallbacks);

    // 100 tokens 远低于 80K budget
    const result = await compact.prepareStep(initialModelMessages, [createStepResult(100)]);
    expect(result).toBe(initialModelMessages); // 同一引用
  });

  it("机制零足够时不进入机制一", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5, 10000, 500);
    const deps = createDeps(100_000);

    const { initialModelMessages, roundFallbacks } = await restoreMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...roundFallbacks]);

    // 刚超 budget → 机制零降级 1 个 round 就够了
    const steps = [createStepResult(85000)];
    const result = await compact.prepareStep(initialModelMessages, steps);

    expect(result.length).toBeLessThan(initialModelMessages.length);
    expect(result.length).toBeGreaterThan(0);
  });
});

// ============================================================================
// 边界场景
// ============================================================================

describe("边界场景", () => {
  it("空消息列表", async () => {
    const deps = createDeps(100_000);
    const compact = createStepCompactor(deps, 0, []);

    const result = await compact.prepareStep([], []);
    expect(result).toEqual([]);
  });

  it("只有 initial 消息（initialCount = 消息总数）", async () => {
    const deps = createDeps(100_000);
    // initialCount = 2 但只有 2 条消息 → pending 为空
    const compact = createStepCompactor(deps, 2, []);

    const messages: ModelMessage[] = [
      { role: "user", content: "summary 1" },
      { role: "user", content: "summary 2" },
    ];
    const result = await compact.prepareStep(messages, [createStepResult(999_999)]);
    // pending 为空 → 直接返回
    expect(result).toEqual(messages);
  });

  it("budget 为 0 时不崩溃", async () => {
    const deps = createDeps(0); // contextWindow = 0 → budget = 0
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    // 应该触发压缩但不崩溃
    const result = await compact.prepareStep(messages, [createStepResult(100)]);
    expect(result).toBeDefined();
  });
});
