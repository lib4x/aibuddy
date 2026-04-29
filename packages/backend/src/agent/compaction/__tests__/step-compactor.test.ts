import { generateId, type ModelMessage, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../../types";
import { computeBudget } from "../budget";
import { K_RECENT_ROUNDS_RAW } from "../config";
import { ContextLengthError } from "../tiers/drop";
import { prepareInitialMessages } from "../orchestrator";
import { applyCrCandidates, createStepCompactor } from "../step-compactor";
import type { CompactionDeps, CrCandidate, MessageCompaction } from "../types";

/** Build a checkpoint with only lastStepTotalTokens set (common test pattern). */
function checkpoint(lastStepTotalTokens: number): CompactionCheckpoint {
  return {
    compactedRounds: { summarized: 0, dropped: 0 },
    compactedToolIds: [],
    compactedStageIds: [],
    lastStepTotalTokens,
  };
}

/**
 * 根据 contextWindow 计算触发阈值（trigger）budget。
 * 状态机 §1.3：budget = (W - W_system - W_tools - W_OUTPUT) × BUDGET_RATIO
 */
function budgetOf(contextWindow: number) {
  return computeBudget({ contextWindow } as CompactionDeps).budget;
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

/** 可变 token 引用 —— 替代老版 steps[createStepResult(N)]，模拟每步 onStepFinish 写 ctx.lastStepTotalTokens */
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
    getLastStepTotalTokens: tokens ? () => tokens.value : undefined,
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

  it("超预算但无可压缩内容时抛 ContextLengthError（状态机 §8.4.5 D2）", async () => {
    const tokens: TokenRef = { value: 999 };
    const deps = createDeps(100, tokens); // budget=20
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];

    // 无工具、无 fallback → 状态机 §8.4.5 spec：D2 硬失败，抛错给 agent 主循环
    await expect(compact.apply(messages)).rejects.toThrow(ContextLengthError);
  });
});

// ============================================================================
// crCandidates 集成
// ============================================================================

describe("crCandidates 滑动降级", () => {
  it("prepareInitialMessages 为非保护 raw round 生成 fallback", async () => {
    // 8 rounds → totalRounds - K_RECENT_ROUNDS_RAW 个非保护候选（含 idx 0）有 fallback
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const deps = createDeps(200_000);

    const result = await prepareInitialMessages(messages, compactionMap, deps);

    const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;
    expect(result.crCandidates.length).toBe(compactableCount);

    // 每个 candidate 有正确的结构
    for (const cand of result.crCandidates) {
      expect(cand.startUI).toBeGreaterThanOrEqual(0);
      expect(cand.lengthUI).toBe(2); // round 在 UIMessage 层恒为 2 条 (user + assistant)
      expect(cand.summaryUI.role).toBe("user");
      expect(Array.isArray(cand.summaryUI.parts)).toBe(true);
      expect(cand.tokenReduction).toBeGreaterThan(0);
      // 状态机 §8.4.4.2：不应包含最新 K_RECENT_ROUNDS_RAW 个
      expect(cand.roundIndex).toBeGreaterThanOrEqual(0);
      expect(cand.roundIndex).toBeLessThan(totalRounds - K_RECENT_ROUNDS_RAW);
    }
  });

  it("candidate 的 startUI/lengthUI 满足不变量（lengthUI=2，序列化前缀位置正确）", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await prepareInitialMessages(messages, compactionMap, deps);

    for (const cand of result.crCandidates) {
      expect(cand.lengthUI).toBe(2);
      expect(cand.startUI).toBeGreaterThanOrEqual(0);
    }
    // candidates 在 UIMessage 索引上严格递增
    for (let i = 1; i < result.crCandidates.length; i++) {
      expect(result.crCandidates[i].startUI).toBeGreaterThan(result.crCandidates[i - 1].startUI);
    }
  });

  it("部分轮次被 summary 替换后，只有 raw 轮次有 fallback", async () => {
    // 状态机 §8.4.4.2：8 rounds 提供足够候选（K_RECENT 保护后剩 totalRounds - K 个可压）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 5000, 200);
    const deps = createDeps(200_000);
    const lastStepTotalTokens = 50000; // 超 budget≈35K

    const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

    // summary + fallback 不超过总轮数
    expect(result.summarizedRoundCount + result.crCandidates.length).toBeLessThanOrEqual(totalRounds);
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
// ToolCompactionState 跨步骤持久化
// ============================================================================

describe("ToolCompactionState 持久化", () => {
  it("createStepCompactor 创建的函数共享同一个 toolCompactionState", async () => {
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
  it("从最旧（非保护）round 开始降级，oldest-first 顺序", async () => {
    // 8 rounds → 7 个非保护候选有 fallback（K_RECENT_ROUNDS_RAW=1）
    const totalRounds = 8;
    const originalTokens = 5000;
    const summaryTokens = 200;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, originalTokens, summaryTokens);
    const contextWindow = 200_000;
    const tokens: TokenRef = {};
    const deps = createDeps(contextWindow, tokens);
    const budget = budgetOf(contextWindow);
    const reductionPerRound = originalTokens - summaryTokens; // 4800
    // 超 budget，需替换部分非保护轮
    const lastStepTotalTokens = budget + reductionPerRound * 1 + 500;

    const { initialModelMessages, summarizedRoundCount, crCandidates } = await prepareInitialMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(lastStepTotalTokens),
    );

    // 有非保护 raw round → 有 fallback
    expect(crCandidates.length).toBeGreaterThan(0);

    // 不应包含保护 round（最新 K_RECENT_ROUNDS_RAW 个 round；R_1 idx=0 现也是候选）
    for (const fb of crCandidates) {
      expect(fb.roundIndex).toBeGreaterThanOrEqual(0);
      expect(fb.roundIndex).toBeLessThan(totalRounds - K_RECENT_ROUNDS_RAW);
    }

    // 用 crCandidates 创建 step compactor，传真实 summarizedRoundCount
    const compact = createStepCompactor(deps, summarizedRoundCount, crCandidates);

    // 模拟超预算
    tokens.value = budget + 2000;

    const result = await compact.apply(initialModelMessages);
    // 应该降级了一些 round，结果消息更少
    expect(result.messages.length).toBeLessThanOrEqual(initialModelMessages.length);
    // compactedPrefixEnd >= 0 表示有压缩前缀 —— prepareInitialMessages 已 summarize 至少 1 轮（lastStepTotalTokens > budget）
    expect(result.compactedPrefixEnd).toBeGreaterThanOrEqual(0);
  });

  it("不可压缩场景（无 fallback 可消费） → 状态机 §8.4.5 D2 抛 ContextLengthError", async () => {
    // 状态机 §8.4.4.2 K_RECENT 保护 + 极小 budget → 候选可能不存在或 fallback 不够压
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 5000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { initialModelMessages, crCandidates } = await prepareInitialMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...crCandidates]);

    // 超大 token + 受保护轮无法压缩 → D2 抛错（agent 主循环必须处理）
    tokens.value = 1_000_000; // 远超任何合理 budget
    await expect(compact.apply(initialModelMessages)).rejects.toThrow(ContextLengthError);
  });

  it("降级足够后不继续降级", async () => {
    // 8 rounds（K_RECENT 后 totalRounds-K 个可压候选）+ 200K context（budget≈35K, target≈30K）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { initialModelMessages, crCandidates } = await prepareInitialMessages(messages, compactionMap, deps);

    expect(crCandidates.length).toBeGreaterThan(0);

    const compact = createStepCompactor(deps, 0, [...crCandidates]);

    // 刚刚超一点 budget（target≈30K）→ 1 fallback (9.8K reduction) 就够
    tokens.value = 38000; // 略 > budget 35.4K
    const result = await compact.apply(initialModelMessages);

    // fallbacks 应该只消费了 1 个（不是全部）；result 比原始少几条 messages
    expect(result.messages.length).toBeLessThan(initialModelMessages.length);
    expect(compact.roundCompactedCount).toBeLessThan(crCandidates.length);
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

    const { initialModelMessages, crCandidates } = await prepareInitialMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, crCandidates);

    // 100 tokens 远低于 20K budget
    const result = await compact.apply(initialModelMessages);
    expect(result.messages).toBe(initialModelMessages); // 同一引用
  });

  it("Cr 路径（precompute fallback）足够时不需要进入 D-tier", async () => {
    // 状态机 §8.4 Tier 顺序：Ct → Cs → Cr → D；本测试验证 Cr 单独足够时不抛 D2
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 10000, 500);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens); // budget≈35.4K target≈30K

    const { initialModelMessages, crCandidates } = await prepareInitialMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...crCandidates]);

    // 刚超 budget → Cr 消费 1 个 fallback（9.5K 节省）够回到 target
    tokens.value = 38000;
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

    // 用 user→assistant 交替（连续同 role 会被 mergeConsecutiveSameRole 合并 → Anthropic API 要求）
    const messages: ModelMessage[] = [
      { role: "user", content: [{ type: "text", text: "summary 1" }] },
      { role: "assistant", content: [{ type: "text", text: "ack 1" }] },
    ];
    const result = await compact.apply(messages);
    // pending 为空 → 走完整 replayAllUI roundtrip 但内容字节一致（无 Cr/Ct/Cs 决策）
    expect(result.messages).toEqual(messages);
    // initialCount=2 → compactedPrefixEnd = 1
    expect(result.compactedPrefixEnd).toBe(1);
  });

  it("budget 为 0（无可用空间）→ 状态机 §8.4.5 D2 抛 ContextLengthError", async () => {
    const tokens: TokenRef = { value: 100 };
    const deps = createDeps(0, tokens); // contextWindow = 0 → budget = 负数（极端边界）
    const compact = createStepCompactor(deps, 0, []);

    const messages: ModelMessage[] = [{ role: "user", content: "hello" }];
    // 任何 token 都 > budget；无 fallback / 无工具可压 → D2 抛错
    await expect(compact.apply(messages)).rejects.toThrow(ContextLengthError);
  });
});

// ============================================================================
// applyCrCandidates 幂等 + 位置 delta 正确性（UIMessage 层）
// ============================================================================

describe("applyCrCandidates", () => {
  function mkCandidate(startUI: number, label: string, roundIndex = 0): CrCandidate {
    return {
      startUI,
      lengthUI: 2, // round 在 UIMessage 层恒为 2 条 (user + assistant)
      summaryUI: {
        id: generateId(),
        role: "user",
        parts: [{ type: "text", text: `[Round summary ${label}]` }],
      } as UIMessage,
      tokenReduction: 1000,
      roundIndex,
    };
  }

  function mkUserUI(label: string): UIMessage {
    return {
      id: generateId(),
      role: "user",
      parts: [{ type: "text", text: label }],
    } as UIMessage;
  }

  function mkAssistantUI(label: string): UIMessage {
    return {
      id: generateId(),
      role: "assistant",
      parts: [{ type: "text", text: label }],
    } as UIMessage;
  }

  /** 一个 round = 2 条 UIMessage (user + assistant) */
  function mkRound(label: string): UIMessage[] {
    return [mkUserUI(`u-${label}`), mkAssistantUI(`a-${label}`)];
  }

  it("count=0 返回原引用", () => {
    const ui = mkRound("R1");
    const cands = [mkCandidate(0, "S1")];
    expect(applyCrCandidates(ui, cands, 0)).toBe(ui);
  });

  it("count>length 只应用到可用数量", () => {
    const ui = [...mkRound("R1"), mkUserUI("tail")];
    const cands = [mkCandidate(0, "S1")];
    const result = applyCrCandidates(ui, cands, 5); // count > len
    expect(result.length).toBe(2); // 3 - 2 + 1
    const summaryText = (result[0].parts[0] as { text: string }).text;
    expect(summaryText).toContain("S1");
  });

  it("单 candidate 替换：2 条 round → 1 条 summary UIMessage", () => {
    // [tail, u1, a1, tail2]  → 把 idx 1..2 (R1) 替换成 1 条 summary
    const ui = [mkUserUI("tail0"), ...mkRound("R1"), mkUserUI("tail2")];
    const cands = [mkCandidate(1, "S1")]; // startUI=1, lengthUI=2
    const result = applyCrCandidates(ui, cands, 1);
    expect(result.length).toBe(3); // 4 - 2 + 1
    expect(result[0]).toBe(ui[0]); // tail0 untouched
    const summaryText = (result[1].parts[0] as { text: string }).text;
    expect(summaryText).toContain("S1");
    expect(result[2]).toBe(ui[3]); // tail2 untouched
  });

  it("多 candidate 顺序应用：delta 累加正确（lengthUI=2 → delta 每次累加 1）", () => {
    // 初始: [p0, u1, a1, u2, a2, tail] (length=6, idx 0..5)
    // cand1 startUI=1, lengthUI=2 (R1)
    // cand2 startUI=3, lengthUI=2 (R2)
    const ui = [mkUserUI("p0"), ...mkRound("R1"), ...mkRound("R2"), mkUserUI("tail")];
    const cands = [mkCandidate(1, "S1"), mkCandidate(3, "S2")];

    const afterOne = applyCrCandidates(ui, cands, 1);
    expect(afterOne.length).toBe(5); // 6 - 2 + 1
    expect((afterOne[1].parts[0] as { text: string }).text).toContain("S1");

    const afterTwo = applyCrCandidates(ui, cands, 2);
    expect(afterTwo.length).toBe(4); // 5 - 2 + 1
    expect((afterTwo[1].parts[0] as { text: string }).text).toContain("S1");
    // S2 现在在 idx 2（原 startUI=3 - cumulativeDelta=1 = 2）
    expect((afterTwo[2].parts[0] as { text: string }).text).toContain("S2");
    expect(afterTwo[3]).toBe(ui[5]); // tail
  });

  it("幂等：连续调用相同 (ui, cands, count) 字节一致", () => {
    const ui = [mkUserUI("p0"), ...mkRound("R1"), ...mkRound("R2"), mkUserUI("tail")];
    const cands = [mkCandidate(1, "S1"), mkCandidate(3, "S2")];

    const r1 = applyCrCandidates(ui, cands, 2);
    const r2 = applyCrCandidates(ui, cands, 2);
    const r3 = applyCrCandidates(ui, cands, 2);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
  });

  it("不 mutate 入参", () => {
    const ui = [mkUserUI("p0"), ...mkRound("R1"), mkUserUI("tail")];
    const cands = [mkCandidate(1, "S1")];
    const uiBefore = [...ui];
    const candsBefore = cands.map((c) => ({ ...c }));

    applyCrCandidates(ui, cands, 1);

    expect(ui).toEqual(uiBefore);
    expect(cands.map((c) => ({ ...c }))).toEqual(candsBefore);
  });
});

// ============================================================================
// 跨步幂等（核心不变量）
// ============================================================================

describe("跨步幂等", () => {
  it("相同 state + 相同 raw stepMessages → 返回字节一致", async () => {
    // 12 rounds + 200K context（K_RECENT 后 totalRounds-K candidates；Phase 1 标 N summary，剩余给 raw fallback）
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 5000, 200);
    const contextWindow = 200_000;
    const lastStepTotalTokens = budgetOf(contextWindow) + 10000;
    // 两个独立 deps，共用同一个 token 值（但独立引用，互不污染）
    const t1: TokenRef = { value: budgetOf(contextWindow) + 5000 };
    const t2: TokenRef = { value: budgetOf(contextWindow) + 5000 };
    const deps1 = createDeps(contextWindow, t1);
    const deps2 = createDeps(contextWindow, t2);

    const { initialModelMessages, summarizedRoundCount, crCandidates } = await prepareInitialMessages(
      messages,
      compactionMap,
      deps1,
      checkpoint(lastStepTotalTokens),
    );

    // 两个独立的 compactor（同样配置）
    const c1 = createStepCompactor(deps1, summarizedRoundCount, [...crCandidates]);
    const c2 = createStepCompactor(deps2, summarizedRoundCount, [...crCandidates]);

    // 同一 raw stepMessages + 同一 token 值
    const r1 = await c1.apply(initialModelMessages);
    const r2 = await c2.apply(initialModelMessages);

    expect(r1.messages).toEqual(r2.messages);
    expect(r1.compactedPrefixEnd).toBe(r2.compactedPrefixEnd);
  });

  it("同一 compactor 连续两次调用：相同输入 → 输出字节一致", async () => {
    // 12 rounds + 200K contextWindow（K_RECENT 后 totalRounds-K candidates；留足 fallback 给 Cr 消费）
    //
    // 状态机 §5：lastStepTotalTokens 是 LLM 在上一步实测的 totalTokens —— 在生产环境，step 1 发送的是
    // 已压缩的 messages，所以 step 2 的 getLastStepTotalTokens() 反映的是 post-step-1 实际值。
    // 测试用 TokenRef 模拟此契约：step 1 之间预设 high tokens（触发压缩），step 2 前更新为
    // post-compaction 实际值（< budget，无需再压）。验证幂等：state 不变 → output 字节一致。
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 5000, 200);
    const contextWindow = 200_000;
    const tokens: TokenRef = { value: budgetOf(contextWindow) + 5000 };
    const deps = createDeps(contextWindow, tokens);

    const { initialModelMessages, summarizedRoundCount, crCandidates } = await prepareInitialMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(budgetOf(contextWindow) + 10000),
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...crCandidates]);

    // Step 1：超预算 → 触发压缩、消费 fallback
    const r1 = await compact.apply(initialModelMessages);

    // Step 2：模拟"step 1 已压缩 → LLM 看到 post-compaction tokens"。
    // tokens 降到 budget 下，state.appliedFallbackCount 不变 → step 2 应是 no-op，
    // replayAll 重放历史压缩决策，输出与 step 1 字节一致。
    tokens.value = budgetOf(contextWindow) - 1000;
    const r2 = await compact.apply(initialModelMessages);

    expect(r1.messages).toEqual(r2.messages);
    expect(r1.compactedPrefixEnd).toBe(r2.compactedPrefixEnd);
  });

  it("step 1 消费 fallback、step 2 budget 松弛：不退化回 raw", async () => {
    // 8 rounds + 200K context（K_RECENT 后 totalRounds-K candidates；budget≈35K target≈30K）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { initialModelMessages, summarizedRoundCount, crCandidates } = await prepareInitialMessages(
      messages,
      compactionMap,
      deps,
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...crCandidates]);

    // Step 1：超预算 → 消费 fallback（38K 略超 35K，消费 1 个 fallback 9.8K → 28K < target）
    tokens.value = 38000;
    const r1 = await compact.apply(initialModelMessages);
    const step1ConsumedCount = compact.roundCompactedCount;
    expect(step1ConsumedCount).toBeGreaterThan(0);

    // Step 2：totalTokens 回到 budget 下 —— 旧 bug 是"早返回退回 raw"
    tokens.value = 25000;
    const r2 = await compact.apply(initialModelMessages);

    // 即便 budget 松弛，step 2 依旧保持 step 1 的降级（幂等重放）
    expect(r2.messages.length).toBeLessThanOrEqual(r1.messages.length);
    expect(compact.roundCompactedCount).toBe(step1ConsumedCount); // count 不回退
    expect(r2.compactedPrefixEnd).toBe(r1.compactedPrefixEnd);
  });

  it("count-based 消费：appliedFallbackCount 单调递增不回退", async () => {
    // 12 rounds（K_RECENT 后 totalRounds-K candidates）+ 200K context
    // 3 iterations 每次累计消费 1+2+3 = 6 fallbacks，10 candidates 足够
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds, 10000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { initialModelMessages, summarizedRoundCount, crCandidates } = await prepareInitialMessages(
      messages,
      compactionMap,
      deps,
    );
    expect(crCandidates.length).toBeGreaterThan(0);

    const compact = createStepCompactor(deps, summarizedRoundCount, [...crCandidates]);

    const prevCount = [0];
    // step 0: tokens=38K → 消 1 个 (1 累计) → 28.2K ✓
    // step 1: tokens=48K → 再消 2 个 (3 累计) → 28.4K ✓
    // step 2: tokens=58K → 再消 3 个 (6 累计) → 28.6K ✓
    for (let step = 0; step < 3; step++) {
      tokens.value = 38000 + 10000 * step;
      await compact.apply(initialModelMessages);
      const current = compact.roundCompactedCount;
      expect(current).toBeGreaterThanOrEqual(prevCount[prevCount.length - 1]);
      prevCount.push(current);
    }
    expect(prevCount[prevCount.length - 1]).toBeGreaterThan(0);
  });
});
