import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../../types";
import { computeBudget } from "../budget";
import { K_RECENT_ROUNDS_RAW } from "../config";
import { prepareInitialMessages } from "../orchestrator";
import type { CompactionDeps, MessageCompaction } from "../types";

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

/** 创建一条 user ZapvolMessage */
function userMsg(id: string, text = "hello"): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as ZapvolMessage;
}

/** 创建一条 assistant ZapvolMessage（模拟包含工具调用的回复） */
function assistantMsg(id: string, text = "response"): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as ZapvolMessage;
}

/** 创建 N 个完整轮次 [U1, A1, U2, A2, ...] + 一条新 user message */
function createMessages(roundCount: number): ZapvolMessage[] {
  const messages: ZapvolMessage[] = [];
  for (let i = 1; i <= roundCount; i++) {
    messages.push(userMsg(`u${i}`, `question ${i}`));
    messages.push(assistantMsg(`a${i}`, "x".repeat(100))); // 每条 ~100 chars
  }
  // 新 user message（未配对）
  messages.push(userMsg(`u${roundCount + 1}`, "new question"));
  return messages;
}

/** 创建 compactionMap：每个 assistant 消息都有 compaction */
function createCompactionMap(
  roundCount: number,
  originalTokens = 5000,
  summaryTokens = 200,
): Map<string, MessageCompaction> {
  const map = new Map<string, MessageCompaction>();
  for (let i = 1; i <= roundCount; i++) {
    map.set(`a${i}`, {
      roundSummary: {
        results: [`result ${i}`],
        fileChanges: [],
        facts: [],
        keyDecisions: [],
      },
      originalTokens,
      summaryTokens,
    });
  }
  return map;
}

/** 创建最小 CompactionDeps */
function createDeps(contextWindow = 100_000): CompactionDeps {
  return {
    taskId: "test-task",
    storage: {
      read: async () => null,
      write: async () => {},
    },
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

// ============================================================================
// Tests
// ============================================================================

describe("prepareInitialMessages", () => {
  describe("未超阈值 — 全量原始", () => {
    it("所有轮次保持 raw，summarizedRoundCount = 0", async () => {
      // 8 rounds：状态机 §8.4.4.2 K_RECENT 保护后 (totalRounds - K) 个非保护 raw round
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const compactionMap = createCompactionMap(totalRounds);
      const deps = createDeps(200_000); // budget 远超消息大小

      const result = await prepareInitialMessages(messages, compactionMap, deps);

      expect(result.summarizedRoundCount).toBe(0);
      expect(result.initialModelMessages.length).toBeGreaterThan(0);
      // 仅非保护 raw round 有 fallback（最新 K_RECENT_ROUNDS_RAW 轮不入 fallback 队列）
      const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;
      expect(result.roundReplacements.length).toBe(compactableCount);
      // candidates 从旧到新排列（按 UIMessage 索引）
      expect(result.roundReplacements[0].roundStart).toBeLessThan(result.roundReplacements[1].roundStart);
      // 不应包含最新 K_RECENT_ROUNDS_RAW 个（idx >= total - K）；R_1 (idx=0) 现在也是候选
      for (const fb of result.roundReplacements) {
        expect(fb.roundIndex).toBeGreaterThanOrEqual(0);
        expect(fb.roundIndex).toBeLessThan(totalRounds - K_RECENT_ROUNDS_RAW);
      }
    });

    it("首轮（只有 1 条 user message），无 round 无 fallback", async () => {
      const messages = [userMsg("u1", "first question")];
      const compactionMap = new Map<string, MessageCompaction>();
      const deps = createDeps(100_000);

      const result = await prepareInitialMessages(messages, compactionMap, deps);

      expect(result.summarizedRoundCount).toBe(0);
      expect(result.roundReplacements.length).toBe(0);
      expect(result.initialModelMessages.length).toBe(1); // 1 条 user ModelMessage
    });
  });

  describe("超阈值 — 递进压缩", () => {
    it("Phase 2: 从旧到新用 RoundSummary 替换，直到低于阈值", async () => {
      // 状态机 §8.4.4.2 K_RECENT_ROUNDS_RAW 保护 → 8 rounds 中可压缩 idx 0..(total-K-1)
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const originalTokens = 5000;
      const summaryTokens = 200;
      const compactionMap = createCompactionMap(totalRounds, originalTokens, summaryTokens);
      const contextWindow = 200_000;
      const deps = createDeps(contextWindow);
      const budget = budgetOf(contextWindow);
      const reductionPerRound = originalTokens - summaryTokens; // 4800
      // 需要替换 2 轮即可降到 target
      const lastStepTotalTokens = budget + reductionPerRound * 2;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 应该有一些轮次被 summary 替换
      expect(result.summarizedRoundCount).toBeGreaterThan(0);
      // 仅非保护 raw round 才有 fallback；候选中部分被 summarize，剩余可能仍有 fallback
      expect(result.roundReplacements.length).toBeGreaterThanOrEqual(0);
      expect(result.roundReplacements.length).toBeLessThan(totalRounds);
      // 不应包含最新 K_RECENT_ROUNDS_RAW 个
      for (const fb of result.roundReplacements) {
        expect(fb.roundIndex).toBeGreaterThanOrEqual(0);
        expect(fb.roundIndex).toBeLessThan(totalRounds - K_RECENT_ROUNDS_RAW);
      }
    });

    it("所有可压缩轮次都被替换时（K_RECENT 保护剩余 raw，Phase 2 不触发）", async () => {
      // 状态机 §8.4.4.2：8 rounds 中可压缩 (total-K) 个，最新 K 个保护
      // lastStepTotalTokens 调到 Phase 1 后落在 [target, budget] 区间，Phase 2 drop 不触发
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const originalTokens = 5000;
      const summaryTokens = 200;
      const compactionMap = createCompactionMap(totalRounds, originalTokens, summaryTokens);
      const contextWindow = 200_000;
      const deps = createDeps(contextWindow);
      const budget = budgetOf(contextWindow); // ≈35.4K
      const reductionPerRound = originalTokens - summaryTokens; // 4800
      const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;
      // 选择 lastStepTotalTokens 使所有 summary 后 < budget（Phase 2 不触发，summary 全保留）
      const lastStepTotalTokens = budget + reductionPerRound * (compactableCount - 1);

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 所有可压缩轮次被 summary 替换；受保护轮保持 raw
      expect(result.summarizedRoundCount).toBe(compactableCount);
      // 受保护 raw 轮**不创建 fallback**（即使有 RoundSummary），
      // 防止 consumeMoreFallbacks 折叠最新 K 个 round
      // 候选全部 summarized → 没有非保护 raw round → fallbacks.length = 0
      expect(result.roundReplacements.length).toBe(0);
    });

    it("极端超预算时，summary 后仍超预算 → 最旧（非保护）summary 被 dropped", async () => {
      // 状态机 §8.4.4.2：8 rounds → (total-K) 候选可压可丢
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const compactionMap = createCompactionMap(totalRounds, 5000, 200);
      // 用 200K context window 但 lastStepTotalTokens 极大 → 触发 Phase 1 全压 + Phase 2 drop
      const deps = createDeps(200_000);
      const lastStepTotalTokens = 500_000; // 远超 budget≈35K

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 部分 summary 被 dropped，summarizedRoundCount < 候选总数
      const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;
      expect(result.summarizedRoundCount).toBeLessThan(compactableCount);
    });

    it("没有 compaction 数据的轮次保持 raw", async () => {
      const messages = createMessages(3);
      // 只有 R1 有 compaction，R2 R3 没有
      const compactionMap = new Map<string, MessageCompaction>();
      compactionMap.set("a1", {
        roundSummary: { results: ["r1"], fileChanges: [], facts: [], keyDecisions: [] },
        originalTokens: 5000,
        summaryTokens: 200,
      });
      const deps = createDeps(8_000);
      const lastStepTotalTokens = 15000;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // R1 可以被 summary 替换，R2 R3 无 compaction 只能保持 raw
      expect(result.summarizedRoundCount).toBeLessThanOrEqual(1);
    });
  });

  describe("Phase 2 — 丢弃最旧 summary", () => {
    it("所有轮次 summary 后仍超预算时，从旧到新丢弃 summary 轮次", async () => {
      const messages = createMessages(5);
      const compactionMap = createCompactionMap(5, 5000, 200);
      // budget 极小，summary 替换都不够
      const deps = createDeps(500);
      const lastStepTotalTokens = 30000;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 部分或全部 summary 被 dropped，summarizedRoundCount < 5
      // 被 dropped 的不输出，所以 modelMessages 更短
      expect(result.summarizedRoundCount).toBeLessThan(5);
    });

    it("K_RECENT_ROUNDS_RAW 保护：5 轮场景（candidate idx 0..total-K-1，最新 K 保护）", async () => {
      // 状态机 §8.4.4.2 保护：最新 K_RECENT_ROUNDS_RAW 个永久 raw
      // 5 rounds：idx (total-K)..total-1 保护，idx 0..(total-K-1) 候选
      const totalRounds = 5;
      const messages = createMessages(totalRounds);
      const compactionMap = createCompactionMap(totalRounds, 5000, 200);
      const contextWindow = 200_000;
      const deps = createDeps(contextWindow);
      const budget = budgetOf(contextWindow);
      // 调小 lastStepTotalTokens：仅需压 1 个候选即可，不让 Phase 2 触发
      const lastStepTotalTokens = budget + 4500;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      const candidateCount = totalRounds - K_RECENT_ROUNDS_RAW;
      // candidate 轮可压缩，根据 lastStepTotalTokens 决定压几个
      expect(result.summarizedRoundCount).toBeLessThanOrEqual(candidateCount);
      // 受保护 raw 轮不创建 fallback。仅 candidate idx 可能有 fallback
      expect(result.roundReplacements.length).toBeLessThanOrEqual(candidateCount);
    });

    it("Phase 1 替换后仍超预算，Phase 2 丢弃最旧的 summary 直到低于阈值", async () => {
      // 状态机 §8.4.4.2：8 rounds 候选 (total-K) 个；用极超 budget 触发 Phase 2 drop
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const originalTokens = 5000;
      const summaryTokens = 200;
      const compactionMap = createCompactionMap(totalRounds, originalTokens, summaryTokens);
      const contextWindow = 200_000;
      const deps = createDeps(contextWindow);
      const budget = budgetOf(contextWindow);
      const reductionPerRound = originalTokens - summaryTokens; // 4800
      const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;

      // Phase 1 替换全部候选；lastStepTotalTokens 设到再 drop 2 轮 summary 才能降到 budget 下
      const lastStepTotalTokens = budget + reductionPerRound * compactableCount + summaryTokens * 2;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 至少有部分被 dropped（受保护轮不会 drop）
      expect(result.summarizedRoundCount).toBeLessThan(compactableCount);
      expect(result.summarizedRoundCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe("roundReplacements", () => {
    it("从旧到新排列", async () => {
      // 8 rounds → (total-K) 个非保护候选有 fallback
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const compactionMap = createCompactionMap(totalRounds);
      const deps = createDeps(200_000);

      const result = await prepareInitialMessages(messages, compactionMap, deps);

      const compactableCount = totalRounds - K_RECENT_ROUNDS_RAW;
      expect(result.roundReplacements.length).toBe(compactableCount);
      for (let i = 1; i < result.roundReplacements.length; i++) {
        expect(result.roundReplacements[i].roundStart).toBeGreaterThan(result.roundReplacements[i - 1].roundStart);
      }
    });

    it("每个 RoundReplacement 的 roundStart/assistantSummary 字段满足不变量（assistant-role UIMessage）", async () => {
      // state-machine §8.5.1：Cr summary 是 assistant-role —— 替换 raw assistant 位，
      // 保留 raw user 位；U/A 严格交替避免 mergeConsecutiveSameRole 触发。
      // ROUND_UI_SPAN=2 是模块常量不在 per-entry 字段。
      const messages = createMessages(3);
      const compactionMap = createCompactionMap(3);
      const deps = createDeps(100_000);

      const result = await prepareInitialMessages(messages, compactionMap, deps);

      for (const pc of result.roundReplacements) {
        expect(pc.roundStart).toBeGreaterThanOrEqual(0);
        expect(pc.tokenReduction).toBeGreaterThan(0);
        expect(pc.assistantSummary.role).toBe("assistant");
        expect(Array.isArray(pc.assistantSummary.parts)).toBe(true);
      }
    });

    it("已被 summary 替换的轮次不产生 fallback", async () => {
      const messages = createMessages(5);
      const compactionMap = createCompactionMap(5, 5000, 200);
      const contextWindow = 20_000;
      const deps = createDeps(contextWindow);
      const lastStepTotalTokens = budgetOf(contextWindow) + 10000; // 超 budget

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 被 summary 替换的轮次 + raw 轮次的 fallback = 总轮次
      // fallback 只有 raw 轮次的
      const summaryCount = result.summarizedRoundCount;
      const fallbackCount = result.roundReplacements.length;
      expect(summaryCount + fallbackCount).toBeLessThanOrEqual(5);
    });
  });

  describe("lastStepTotalTokens 精度", () => {
    it("有 lastStepTotalTokens 时使用精确值 + 新 user 消息估算", async () => {
      // 状态机 §8.4.4.2：用 8 rounds，K_RECENT 保护后仍有可压缩候选
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      const compactionMap = createCompactionMap(totalRounds, 5000, 200);
      const deps = createDeps(200_000);
      const budget = budgetOf(200_000); // ≈35K

      // lastStepTotalTokens 很小 → 不触发压缩
      const result1 = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(1000));
      expect(result1.summarizedRoundCount).toBe(0);

      // lastStepTotalTokens 超 budget → 触发压缩（summary 或 dropped）
      // state-machine §8.5.1：summary 形态保留 raw user，仅替换 raw assistant，所以
      // initialModelMessages 的条数不会因 summary 而减少（仅 dropped 才减少）。
      // 改为校验 summarizedRoundCount > 0，反映"压缩决策已做"的语义。
      const result2 = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(budget + 20_000));
      expect(result2.summarizedRoundCount).toBeGreaterThan(0);
    });

    it("无 lastStepTotalTokens 时 fallback 为 estimateTokens(全量)", async () => {
      const messages = createMessages(2);
      const compactionMap = createCompactionMap(2);
      const deps = createDeps(100_000);

      const result = await prepareInitialMessages(messages, compactionMap, deps);

      expect(result.summarizedRoundCount).toBe(0);
    });
  });

  describe("混合场景", () => {
    it("部分轮次无 compaction 数据时混合处理", async () => {
      // 状态机 §8.4.4.2：8 rounds 中 R_2 / R_3 / R_4（idx 1, 2, 3）位于可压缩区且有 compaction
      const totalRounds = 8;
      const messages = createMessages(totalRounds);
      // 只有 R_2/R_3/R_4 有 compaction（idx 1, 2, 3 —— 都在可压缩区 idx 1-4）
      const compactionMap = new Map<string, MessageCompaction>();
      for (const i of [2, 3, 4]) {
        compactionMap.set(`a${i}`, {
          roundSummary: { results: [`r${i}`], fileChanges: [], facts: [], keyDecisions: [] },
          originalTokens: 5000,
          summaryTokens: 200,
        });
      }
      const deps = createDeps(200_000);
      const budget = budgetOf(200_000);
      const lastStepTotalTokens = budget + 10000;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // 有 compaction 且在可压缩区的被 summary 替换
      expect(result.summarizedRoundCount).toBeGreaterThan(0);
      expect(result.summarizedRoundCount).toBeLessThanOrEqual(3); // 最多 3 轮有 compaction
    });

    it("tokenReduction 为负（摘要比原始大）时不替换", async () => {
      const messages = createMessages(3);
      // 故意设置 summaryTokens > originalTokens
      const compactionMap = createCompactionMap(3, 100, 500);
      const deps = createDeps(1_000);
      const lastStepTotalTokens = 2000;

      const result = await prepareInitialMessages(messages, compactionMap, deps, checkpoint(lastStepTotalTokens));

      // tokenReduction = 100 - 500 = -400 → 不应替换
      // 但由于 computeRoundStatuses 检查 reduction > 0，这些轮次保持 raw
      // summarizedRoundCount 应该是 0（无有效替换）
      expect(result.summarizedRoundCount).toBe(0);
    });
  });

  describe("超大用户 tail 转文件", () => {
    it(
      "tail 中的巨型 text part 被写入沙箱并替换为占位符",
      async () => {
        // contextWindow=500 → budget=100 → tailCeiling=50 tokens
        // 构造一段易被 tokenizer 拆散的文本（数字 + 空格，BPE 合并度低），几 K chars 稳稳 >50 tokens
        const writes: Array<{ path: string; content: string }> = [];
        const deps: CompactionDeps = {
          ...createDeps(500),
          storage: {
            read: async () => null,
            write: async (path, content) => {
              writes.push({ path, content });
            },
          },
        };

        const hugeText = Array.from({ length: 2000 }, (_, i) => `${i % 100} `).join("");
        const messages: ZapvolMessage[] = [
          userMsg("u1", "prior question"),
          assistantMsg("a1", "prior answer"),
          { id: "u2", role: "user", parts: [{ type: "text", text: hugeText }] } as ZapvolMessage,
        ];
        const compactionMap = createCompactionMap(1);

        const result = await prepareInitialMessages(messages, compactionMap, deps);

        // 沙箱写入发生了，路径格式为 user-input-{msgId}-{partIdx}.txt
        expect(writes.length).toBeGreaterThanOrEqual(1);
        const tailWrite = writes.find((w) => w.path.includes("user-input-u2-0"));
        expect(tailWrite).toBeDefined();
        expect(tailWrite?.content).toBe(hugeText);

        // initialModelMessages 中不再包含原文 —— 最后一条 user 消息的 text 改为占位符
        const rendered = JSON.stringify(result.initialModelMessages);
        expect(rendered).not.toContain(hugeText);
        expect(rendered).toContain("offloaded to sandbox file");
      },
      30_000,
    );

    it("tail 未超阈值时不动（短消息保持原样）", async () => {
      const writes: Array<{ path: string; content: string }> = [];
      const deps: CompactionDeps = {
        ...createDeps(100_000),
        storage: {
          read: async () => null,
          write: async (path, content) => {
            writes.push({ path, content });
          },
        },
      };

      const messages = createMessages(2); // tail 是普通短 user 消息
      const compactionMap = createCompactionMap(2);

      await prepareInitialMessages(messages, compactionMap, deps);

      // 不应产生 user-input offload 文件
      const userInputWrites = writes.filter((w) => w.path.includes("user-input-"));
      expect(userInputWrites.length).toBe(0);
    });
  });
});
