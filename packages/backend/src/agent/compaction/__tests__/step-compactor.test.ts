import { generateId, type ModelMessage, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import { ContextLengthError } from "../../errors";
import type { CompactionCheckpoint } from "../../types";
import { computeBudget } from "../budget";
import { K_RECENT_ROUNDS_RAW } from "../config";
import { prepareRoundMessages } from "../orchestrator";
import { applyRoundReplacements, createStepCompactor } from "../step-compactor";
import type { CompactionDeps, MessageCompaction, RoundReplacement } from "../types";

/** Build a checkpoint with only lastStepTotalTokens set (common test pattern). */
function checkpoint(lastStepTotalTokens: number): CompactionCheckpoint {
  return { lastStepTotalTokens };
}

/** 根据 contextWindow 计算触发阈值:trigger = wEff - BUFFER */
function triggerOf(contextWindow: number) {
  return computeBudget({ contextWindow } as CompactionDeps).trigger;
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
  // v2: bumped defaults so each summary saves ~29.5K (vs ~4.8K under v1).
  // New BUFFER-based trigger (~137K for 200K window) requires substantial
  // per-round savings; the old 5K/200 default left setup consuming all rounds.
  originalTokens = 30_000,
  summaryTokens = 500,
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
// roundReplacements 集成
// ============================================================================

describe("roundReplacements 滑动降级", () => {
  it("prepareRoundMessages 为所有 raw round 生成 fallback (含 K_RECENT,protectedFromIndex 标记保护边界)", async () => {
    // v2: roundReplacements 含所有 raw round(共 8 个);protectedFromIndex 标 K_RECENT 边界
    // C3 phase 只激活 [0, protectedFromIndex);C4 phase 才动 [protectedFromIndex, length)
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const deps = createDeps(200_000);

    const result = await prepareRoundMessages(messages, compactionMap, deps);

    // 所有 raw round 都有 fallback(含 K_RECENT 保护的)
    expect(result.roundReplacements.length).toBe(totalRounds);
    // protectedFromIndex 标记保护边界 —— K_RECENT_ROUNDS_RAW 个 round 在末尾
    expect(result.protectedFromIndex).toBe(totalRounds - K_RECENT_ROUNDS_RAW);

    // 每个 replacement 有正确的结构
    for (const pc of result.roundReplacements) {
      expect(pc.roundStart).toBeGreaterThanOrEqual(0);
      expect(pc.assistantSummary.role).toBe("assistant");
      expect(Array.isArray(pc.assistantSummary.parts)).toBe(true);
      expect(pc.tokenReduction).toBeGreaterThan(0);
      expect(pc.roundIndex).toBeGreaterThanOrEqual(0);
      expect(pc.roundIndex).toBeLessThan(totalRounds);
    }
  });

  it("replacement 的 roundStart 满足不变量（序列化前缀位置正确，从旧到新严格递增）", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await prepareRoundMessages(messages, compactionMap, deps);

    for (const pc of result.roundReplacements) {
      expect(pc.roundStart).toBeGreaterThanOrEqual(0);
    }
    // candidates 在 UIMessage 索引上严格递增
    for (let i = 1; i < result.roundReplacements.length; i++) {
      expect(result.roundReplacements[i].roundStart).toBeGreaterThan(result.roundReplacements[i - 1].roundStart);
    }
  });

  it("部分轮次被 summary 替换后，只有 raw 轮次有 fallback", async () => {
    // 8 rounds 提供足够候选（K_RECENT 保护后剩 totalRounds - K 个可压）
    // v2: per-round savings 升至 ~29.5K（BUFFER 语义下需要更大节省）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const deps = createDeps(200_000);
    // 触发设置阶段压缩：超过 trigger
    const lastStepTotalTokens = triggerOf(200_000) + 15_000;

    const result = await prepareRoundMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

    // summary + fallback 不超过总轮数
    expect(result.summarizedRoundCount + result.roundReplacements.length).toBeLessThanOrEqual(totalRounds);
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
// ToolCompaction 跨步骤持久化
// ============================================================================

describe("ToolCompaction 持久化", () => {
  it("createStepCompactor 创建的函数共享同一个 toolCompaction", async () => {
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
    // v2: 用默认 createCompactionMap（30K/500 → 29.5K savings 每 round）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const contextWindow = 200_000;
    const tokens: TokenRef = {};
    const deps = createDeps(contextWindow, tokens);
    const budget = triggerOf(contextWindow);
    // 超 trigger,需替换部分非保护轮
    const lastStepTotalTokens = budget + 15_000;

    const { modelMessages, summarizedRoundCount, roundReplacements, protectedFromIndex } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(lastStepTotalTokens),
    );

    // v2: roundReplacements 含所有 raw round(含 K_RECENT 保护的);protectedFromIndex 标边界
    expect(roundReplacements.length).toBeGreaterThan(0);
    expect(protectedFromIndex).toBeLessThanOrEqual(roundReplacements.length);

    // 用 roundReplacements 创建 step compactor,传真实 summarizedRoundCount + protectedFromIndex
    const compact = createStepCompactor(deps, summarizedRoundCount, roundReplacements, protectedFromIndex);

    // 模拟超预算
    tokens.value = budget + 2000;

    const result = await compact.apply(modelMessages);
    // 应该降级了一些 round，结果消息更少
    expect(result.messages.length).toBeLessThanOrEqual(modelMessages.length);
    // compactedPrefixEnd >= 0 表示有压缩前缀 —— prepareRoundMessages 已 summarize 至少 1 轮（lastStepTotalTokens > budget）
    expect(result.compactedPrefixEnd).toBeGreaterThanOrEqual(0);
  });

  it("不可压缩场景（无 fallback 可消费） → 状态机 §8.4.5 D2 抛 ContextLengthError", async () => {
    // 状态机 §8.4.4.2 K_RECENT 保护 + 极小 budget → 候选可能不存在或 fallback 不够压
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3, 5000, 200);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { modelMessages, roundReplacements } = await prepareRoundMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...roundReplacements]);

    // 超大 token + 受保护轮无法压缩 → D2 抛错（agent 主循环必须处理）
    tokens.value = 1_000_000; // 远超任何合理 budget
    await expect(compact.apply(modelMessages)).rejects.toThrow(ContextLengthError);
  });

  it("降级足够后不继续降级", async () => {
    // 8 rounds + 200K context（trigger≈137K, stop≈97K）
    // v2: 默认 createCompactionMap（29.5K savings 每 round）→ 1-2 fallback 即可
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { modelMessages, roundReplacements } = await prepareRoundMessages(messages, compactionMap, deps);

    expect(roundReplacements.length).toBeGreaterThan(0);

    const compact = createStepCompactor(deps, 0, [...roundReplacements]);

    // 刚刚超一点 trigger（stop=97K）→ 1-2 fallback 就够（29.5K savings each）
    tokens.value = triggerOf(200_000) + 3_000;
    const result = await compact.apply(modelMessages);

    // 部分激活、未触发 D2：roundCompactedCount > 0 但 < total candidates
    expect(compact.roundCompactedCount).toBeGreaterThan(0);
    expect(compact.roundCompactedCount).toBeLessThan(roundReplacements.length);
    // state-machine §8.5.1：Cr 替换 raw assistant 不改变消息数（保留 raw user），所以
    // result.messages.length 与 modelMessages.length 相等是预期行为；只在 dropped
    // 路径才会缩短。本测试场景仅 Cr 激活，长度等价。
    expect(result.messages.length).toBe(modelMessages.length);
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

    const { modelMessages, roundReplacements } = await prepareRoundMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, roundReplacements);

    // 100 tokens 远低于 20K budget
    const result = await compact.apply(modelMessages);
    expect(result.messages).toBe(modelMessages); // 同一引用
  });

  it("Cr 路径（precompute fallback）足够时不需要进入 D-tier", async () => {
    // v2: Tier 顺序 Ct → Cr → D；本测试验证 Cr 单独足够时不抛 D2
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { modelMessages, roundReplacements } = await prepareRoundMessages(messages, compactionMap, deps);

    const compact = createStepCompactor(deps, 0, [...roundReplacements]);

    // 刚超 trigger → Cr 消费 1-2 fallback（29.5K savings each）够回到 stop
    tokens.value = triggerOf(200_000) + 3_000;
    const result = await compact.apply(modelMessages); // 不抛 ContextLengthError 即通过

    // 不抛 D2 → 走完 Cr 后 result 拿到（messages 长度不变，因 Cr 仅替换 assistant 位）
    expect(compact.roundCompactedCount).toBeGreaterThan(0);
    expect(result.messages.length).toBe(modelMessages.length);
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

  it("只有 initial 消息（prefix = 消息总数）", async () => {
    const tokens: TokenRef = { value: 999_999 };
    const deps = createDeps(100_000, tokens);
    // summarizedRoundCount=1 → prefix UIMessage 数 = 1 × 2 = 2（U_raw + A_summary 对）
    // 与 messages 总数 2 相等 → pending 为空
    const compact = createStepCompactor(deps, 1, []);

    // U/A 交替：1 个 summarized round 对应 (raw user, summary assistant)
    const messages: ModelMessage[] = [
      { role: "user", content: [{ type: "text", text: "raw user R1" }] },
      { role: "assistant", content: [{ type: "text", text: "summary R1" }] },
    ];
    const result = await compact.apply(messages);
    // pending 为空 → 走完整 replayAllUI roundtrip 但内容字节一致（无 Cr/Ct/Cs 决策）
    expect(result.messages).toEqual(messages);
    // prefix UI count = 2 → compactedPrefixEnd = 1（最后一条 prefix UI 的 idx）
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
// applyRoundReplacements 幂等 + 位置稳定性（UIMessage 层）
// ============================================================================

describe("applyRoundReplacements", () => {
  function mkReplacement(roundStart: number, label: string, roundIndex = 0): RoundReplacement {
    return {
      roundIndex,
      assistantId: `a${roundIndex + 1}`,
      roundStart,
      // assistant-role summary(state-machine §8.5.1):替换 roundStart+1 位的 raw assistant;
      // U/A 严格交替避免 mergeConsecutiveSameRole 触发
      assistantSummary: {
        id: generateId(),
        role: "assistant",
        parts: [{ type: "text", text: `[Round summary ${label}]` }],
      } as UIMessage,
      tokenReduction: 1000,
      originalTokens: 5000,
      summaryTokens: 200,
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
    const cands = [mkReplacement(0, "S1")];
    expect(applyRoundReplacements(ui, cands, 0)).toBe(ui);
  });

  it("count>length 只应用到可用数量", () => {
    // [u-R1, a-R1, tail]：cand roundStart=0 → 保留 ui[0] (u-R1)，替换 ui[1] 为 summary，保留 ui[2] (tail)
    const ui = [...mkRound("R1"), mkUserUI("tail")];
    const cands = [mkReplacement(0, "S1")];
    const result = applyRoundReplacements(ui, cands, 5); // count > len
    expect(result.length).toBe(3); // 长度不变
    expect(result[0]).toBe(ui[0]); // raw user 保留
    expect(result[1].role).toBe("assistant"); // summary 是 assistant
    const summaryText = (result[1].parts[0] as { text: string }).text;
    expect(summaryText).toContain("S1");
    expect(result[2]).toBe(ui[2]); // tail untouched
  });

  it("单 candidate 替换：保留 user_R1，仅替换 assistant_R1 为 summary", () => {
    // [tail0, u-R1, a-R1, tail2]: replacement roundStart=1, ROUND_UI_SPAN=2
    // → 保留 idx 1 (u-R1)，替换 idx 2 (a-R1) 为 summary，长度不变
    const ui = [mkUserUI("tail0"), ...mkRound("R1"), mkUserUI("tail2")];
    const cands = [mkReplacement(1, "S1")];
    const result = applyRoundReplacements(ui, cands, 1);
    expect(result.length).toBe(4); // 长度不变
    expect(result[0]).toBe(ui[0]); // tail0 untouched
    expect(result[1]).toBe(ui[1]); // u-R1 保留（raw user 不动）
    expect(result[2].role).toBe("assistant"); // summary 是 assistant
    expect((result[2].parts[0] as { text: string }).text).toContain("S1");
    expect(result[3]).toBe(ui[3]); // tail2 untouched
  });

  it("多 candidate 顺序应用：cumulativeDelta 恒 0（数组长度不变，原 roundStart 直接生效）", () => {
    // 初始: [p0, u-R1, a-R1, u-R2, a-R2, tail] (length=6, idx 0..5)
    // cand1 roundStart=1, cand2 roundStart=3
    const ui = [mkUserUI("p0"), ...mkRound("R1"), ...mkRound("R2"), mkUserUI("tail")];
    const cands = [mkReplacement(1, "S1"), mkReplacement(3, "S2")];

    const afterOne = applyRoundReplacements(ui, cands, 1);
    expect(afterOne.length).toBe(6); // 长度不变
    expect(afterOne[1]).toBe(ui[1]); // u-R1 保留
    expect((afterOne[2].parts[0] as { text: string }).text).toContain("S1"); // a-R1 替换为 S1
    expect(afterOne[3]).toBe(ui[3]); // u-R2 untouched
    expect(afterOne[4]).toBe(ui[4]); // a-R2 untouched

    const afterTwo = applyRoundReplacements(ui, cands, 2);
    expect(afterTwo.length).toBe(6); // 长度不变
    expect(afterTwo[1]).toBe(ui[1]); // u-R1 保留
    expect((afterTwo[2].parts[0] as { text: string }).text).toContain("S1");
    expect(afterTwo[3]).toBe(ui[3]); // u-R2 保留（cand2 的 roundStart=3 直接生效，无 delta）
    expect((afterTwo[4].parts[0] as { text: string }).text).toContain("S2"); // a-R2 替换为 S2
    expect(afterTwo[5]).toBe(ui[5]); // tail untouched
  });

  it("幂等：连续调用相同 (ui, cands, count) 字节一致", () => {
    const ui = [mkUserUI("p0"), ...mkRound("R1"), ...mkRound("R2"), mkUserUI("tail")];
    const cands = [mkReplacement(1, "S1"), mkReplacement(3, "S2")];

    const r1 = applyRoundReplacements(ui, cands, 2);
    const r2 = applyRoundReplacements(ui, cands, 2);
    const r3 = applyRoundReplacements(ui, cands, 2);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
  });

  it("不 mutate 入参", () => {
    const ui = [mkUserUI("p0"), ...mkRound("R1"), mkUserUI("tail")];
    const cands = [mkReplacement(1, "S1")];
    const uiBefore = [...ui];
    const candsBefore = cands.map((c) => ({ ...c }));

    applyRoundReplacements(ui, cands, 1);

    expect(ui).toEqual(uiBefore);
    expect(cands.map((c) => ({ ...c }))).toEqual(candsBefore);
  });

  it("U/A 严格交替：apply 后不产生连续同 role（mergeConsecutiveSameRole 防御）", () => {
    // 这是新形态的核心不变量：summary 是 assistant-role，替换原 raw assistant 位
    // → 数组维持 [u, a, u, a, ...] 严格交替 → toModelMessages 不触发合并。
    //
    // 用现实的 U/A 严格交替输入（模拟 prepareRoundMessages 输出 + tail user）。
    const ui = [...mkRound("R1"), ...mkRound("R2"), mkUserUI("tail")];
    // R1 roundStart=0, R2 roundStart=2
    const cands = [mkReplacement(0, "S1"), mkReplacement(2, "S2")];

    const result = applyRoundReplacements(ui, cands, 2);
    for (let i = 0; i < result.length - 1; i++) {
      if (result[i].role === "user" || result[i].role === "assistant") {
        expect(result[i].role).not.toBe(result[i + 1].role);
      }
    }
  });
});

// ============================================================================
// 跨步幂等（核心不变量）
// ============================================================================

describe("跨步幂等", () => {
  it("相同 state + 相同 raw stepMessages → 返回字节一致", async () => {
    // 12 rounds + 200K context（K_RECENT 后 totalRounds-K candidates；v2: 默认 createCompactionMap）
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const contextWindow = 200_000;
    const lastStepTotalTokens = triggerOf(contextWindow) + 10000;
    // 两个独立 deps，共用同一个 token 值（但独立引用，互不污染）
    const t1: TokenRef = { value: triggerOf(contextWindow) + 5000 };
    const t2: TokenRef = { value: triggerOf(contextWindow) + 5000 };
    const deps1 = createDeps(contextWindow, t1);
    const deps2 = createDeps(contextWindow, t2);

    const { modelMessages, summarizedRoundCount, roundReplacements } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps1,
      checkpoint(lastStepTotalTokens),
    );

    // 两个独立的 compactor（同样配置）
    const c1 = createStepCompactor(deps1, summarizedRoundCount, [...roundReplacements]);
    const c2 = createStepCompactor(deps2, summarizedRoundCount, [...roundReplacements]);

    // 同一 raw stepMessages + 同一 token 值
    const r1 = await c1.apply(modelMessages);
    const r2 = await c2.apply(modelMessages);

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
    const compactionMap = createCompactionMap(totalRounds);
    const contextWindow = 200_000;
    const tokens: TokenRef = { value: triggerOf(contextWindow) + 5000 };
    const deps = createDeps(contextWindow, tokens);

    const { modelMessages, summarizedRoundCount, roundReplacements } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
      checkpoint(triggerOf(contextWindow) + 10000),
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundReplacements]);

    // Step 1：超预算 → 触发压缩、消费 fallback
    const r1 = await compact.apply(modelMessages);

    // Step 2：模拟"step 1 已压缩 → LLM 看到 post-compaction tokens"。
    // tokens 降到 budget 下，state.appliedFallbackCount 不变 → step 2 应是 no-op，
    // replayAll 重放历史压缩决策，输出与 step 1 字节一致。
    tokens.value = triggerOf(contextWindow) - 1000;
    const r2 = await compact.apply(modelMessages);

    expect(r1.messages).toEqual(r2.messages);
    expect(r1.compactedPrefixEnd).toBe(r2.compactedPrefixEnd);
  });

  it("step 1 消费 fallback、step 2 budget 松弛：不退化回 raw", async () => {
    // 8 rounds + 200K context（v2: trigger≈137K target≈97K, BUFFER=40K）
    const totalRounds = 8;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { modelMessages, summarizedRoundCount, roundReplacements } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundReplacements]);

    // Step 1：超预算 → 消费 fallback（trigger+3K 略超 trigger，消费 1 个 fallback 29.5K → < stop）
    tokens.value = triggerOf(200_000) + 3_000;
    const r1 = await compact.apply(modelMessages);
    const step1ConsumedCount = compact.roundCompactedCount;
    expect(step1ConsumedCount).toBeGreaterThan(0);

    // Step 2：totalTokens 回到 budget 下 —— 旧 bug 是"早返回退回 raw"
    tokens.value = triggerOf(200_000) - 10_000;
    const r2 = await compact.apply(modelMessages);

    // 即便 budget 松弛，step 2 依旧保持 step 1 的降级（幂等重放）
    expect(r2.messages.length).toBeLessThanOrEqual(r1.messages.length);
    expect(compact.roundCompactedCount).toBe(step1ConsumedCount); // count 不回退
    expect(r2.compactedPrefixEnd).toBe(r1.compactedPrefixEnd);
  });

  it("count-based 消费：appliedFallbackCount 单调递增不回退", async () => {
    // 12 rounds（K_RECENT 后 totalRounds-K candidates）+ 200K context
    // v2: 默认 createCompactionMap，每 round savings ~29.5K
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const deps = createDeps(200_000, tokens);

    const { modelMessages, summarizedRoundCount, roundReplacements } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
    );
    expect(roundReplacements.length).toBeGreaterThan(0);

    const compact = createStepCompactor(deps, summarizedRoundCount, [...roundReplacements]);

    const prevCount = [0];
    // 逐步增加 tokens pressure（trigger=137K → +3K, +33K, +63K）→ 单调递增的消费
    const baseTokens = triggerOf(200_000);
    for (let step = 0; step < 3; step++) {
      tokens.value = baseTokens + 3_000 + 30_000 * step;
      await compact.apply(modelMessages);
      const current = compact.roundCompactedCount;
      expect(current).toBeGreaterThanOrEqual(prevCount[prevCount.length - 1]);
      prevCount.push(current);
    }
    expect(prevCount[prevCount.length - 1]).toBeGreaterThan(0);
  });
});

// ============================================================================
// Phase 3: C4 K_RECENT 降级 + reminder 注入
// ============================================================================

describe("C4 K_RECENT 降级", () => {
  it("C3 用尽仍超 stop → C4 激活 K_RECENT 保护 round + 调用 addReminder", async () => {
    // 设计:trigger=137K, stop=97K, BUFFER=40K (200K 窗口)
    // - 12 rounds * 30K savings each = max 360K reduction
    // - lastStepTotalTokens 设置到很高,让所有非保护 round 全压缩仍超 stop → 触发 C4
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const reminders: string[] = [];
    const deps: CompactionDeps = {
      ...createDeps(200_000, tokens),
      addReminder: (text) => reminders.push(text),
    };

    const { modelMessages, summarizedRoundCount, roundReplacements, protectedFromIndex } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
    );

    expect(roundReplacements.length).toBe(totalRounds);
    expect(protectedFromIndex).toBe(totalRounds - K_RECENT_ROUNDS_RAW);

    const compact = createStepCompactor(deps, summarizedRoundCount, roundReplacements, protectedFromIndex);

    // 极端超 trigger:11 个非保护 round × 29.5K = 324.5K 节省不够,触发 C4
    // 实际:tokens 至少 trigger + 11 * 29.5K + 一点 = 462K
    tokens.value = triggerOf(200_000) + 11 * 29_500 + 5_000; // ~467K

    await compact.apply(modelMessages);

    // C4 触发:appliedCount 超过 protectedFromIndex
    expect(compact.roundCompactedCount).toBeGreaterThan(protectedFromIndex);
    // C4 注入了 reminder
    expect(reminders.length).toBeGreaterThan(0);
    expect(reminders[0]).toContain("[Context degraded]");
    expect(reminders[0]).toContain("R_"); // 含 round index 引用
    expect(reminders[0]).toContain("read_file");
  });

  it("C3 即够 → C4 不触发,不发 reminder", async () => {
    const totalRounds = 12;
    const messages = createMessages(totalRounds);
    const compactionMap = createCompactionMap(totalRounds);
    const tokens: TokenRef = {};
    const reminders: string[] = [];
    const deps: CompactionDeps = {
      ...createDeps(200_000, tokens),
      addReminder: (text) => reminders.push(text),
    };

    const { modelMessages, summarizedRoundCount, roundReplacements, protectedFromIndex } = await prepareRoundMessages(
      messages,
      compactionMap,
      deps,
    );

    const compact = createStepCompactor(deps, summarizedRoundCount, roundReplacements, protectedFromIndex);

    // 轻微超 trigger,1-2 个 C3 fallback 即够
    tokens.value = triggerOf(200_000) + 5_000;

    await compact.apply(modelMessages);

    // appliedCount < protectedFromIndex(只动了 C3,没动 K_RECENT)
    expect(compact.roundCompactedCount).toBeLessThanOrEqual(protectedFromIndex);
    // 没注入 reminder
    expect(reminders.length).toBe(0);
  });
});
