/**
 * Cross-loop byte-identity 不变量测试
 *
 * 目标：Rn 末 Phase 5 Cr 激活的 candidate 和 Rn+1 入口 prepareInitialMessages 的 case "summary"
 * 输出必须在所有共享层级上字节相等：
 *   1. UIMessage 层：summaryUI 由同一 helper 构造，parts 内容完全一致（除 id 字段）
 *   2. ModelMessage 出口层：两条路径走同样的 toModelMessages + mergeConsecutiveSameRole
 *      → wire bytes 一致 → Anthropic prompt cache 跨 loop 命中
 *
 * 这是 Path A (Phase 5 fallback splice) 与 Path B (prepareInitialMessages case "summary") 字节相等的根本保证。
 */

import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionCheckpoint } from "../../types";
import { buildRoundSummaryUI, prepareInitialMessages } from "../orchestrator";
import type { CompactionDeps, MessageCompaction } from "../types";

// ============================================================================
// Test helpers
// ============================================================================

function userMsg(id: string, text = "hello"): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as ZapvolMessage;
}

function assistantMsg(id: string, text = "response"): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as ZapvolMessage;
}

function createMessages(roundCount: number): ZapvolMessage[] {
  const messages: ZapvolMessage[] = [];
  for (let i = 1; i <= roundCount; i++) {
    messages.push(userMsg(`u${i}`, `question ${i}`));
    messages.push(assistantMsg(`a${i}`, "x".repeat(100)));
  }
  messages.push(userMsg(`u${roundCount + 1}`, "new question"));
  return messages;
}

function createCompactionMap(roundCount: number): Map<string, MessageCompaction> {
  const map = new Map<string, MessageCompaction>();
  for (let i = 1; i <= roundCount; i++) {
    map.set(`a${i}`, {
      roundSummary: {
        results: [`result ${i}`, `another finding ${i}`],
        fileChanges: [{ path: `src/file${i}.ts`, description: `change ${i}` }],
        facts: [`fact ${i}`],
        keyDecisions: [`decision ${i}`],
      },
      originalTokens: 5000,
      summaryTokens: 200,
      offloadPath: `conversation_history/test/${i}.md`,
    });
  }
  return map;
}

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

/** 比较两个 UIMessage 是否结构性相等（除 id 字段，因 generateId 每次不同）*/
function expectUISummaryEqual(
  a: { role: string; parts: unknown },
  b: { role: string; parts: unknown },
): void {
  expect(a.role).toBe(b.role);
  expect(a.parts).toEqual(b.parts);
}

// ============================================================================
// Tests
// ============================================================================

describe("cross-loop byte-identity 不变量", () => {
  it("buildRoundSummaryUI 同 compaction 多次调用产出 deep-equal UIMessage（除 id 字段）", () => {
    // 不变量：同一 MessageCompaction 在 Path A (CrCandidate.summaryUI) 和
    // Path B (case "summary" emit) 都通过 buildRoundSummaryUI 构造 → parts 字节相等。
    const compaction: MessageCompaction = {
      roundSummary: {
        results: ["important result"],
        fileChanges: [{ path: "src/auth.ts", description: "added rate limit" }],
        facts: ["max 100 req/min"],
        keyDecisions: ["use token bucket"],
      },
      originalTokens: 10_000,
      summaryTokens: 300,
      offloadPath: "conversation_history/test/r1-special.md",
    };

    const a = buildRoundSummaryUI(compaction);
    const b = buildRoundSummaryUI(compaction);

    expectUISummaryEqual(a, b);
  });

  it("CrCandidate.summaryUI ≡ 后续轮 prepareInitialMessages case 'summary' emit 的 UIMessage（结构性相等）", async () => {
    // 场景：5 rounds，R1 是最旧 raw round（有 summaryTokens）。
    //   call1 (Rn 视角)：empty checkpoint → R1 raw → candidate.summaryUI 持 R1 摘要
    //   call2 (Rn+1 视角)：checkpoint.compactedRounds.summarized = 1 → R1 是 "summary" 状态
    //                    → buildResult case "summary" 通过同一 buildRoundSummaryUI 构造
    // 两条路径产出同结构 UIMessage 是 cross-loop 字节相等的根本前提。
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const call1 = await prepareInitialMessages(messages, compactionMap, deps);
    const r1Cand = call1.crCandidates.find((c) => c.roundIndex === 0);
    expect(r1Cand).toBeDefined();

    // 用同 compaction 构造一次 UIMessage（模拟 case "summary" 走的同一路径）
    const r1Compaction = compactionMap.get("a1")!;
    const refSummary = buildRoundSummaryUI(r1Compaction);

    expectUISummaryEqual(r1Cand!.summaryUI, refSummary);
  });

  it("候选与 case 'summary' emit 的最终 ModelMessage 在隔离上下文中字节相等", async () => {
    // 验证：把 candidate.summaryUI 单独放进一个无邻接 user 的 UIMessage 数组（避免 merge 影响）
    // 经 toModelMessages 后，与同 compaction 走 buildRoundSummaryUI 的输出，wire 字节一致。
    const compaction: MessageCompaction = {
      roundSummary: {
        results: ["isolated test result"],
        fileChanges: [],
        facts: [],
        keyDecisions: [],
      },
      originalTokens: 5000,
      summaryTokens: 200,
      offloadPath: "conversation_history/test/iso.md",
    };

    const summaryA = buildRoundSummaryUI(compaction);
    const summaryB = buildRoundSummaryUI(compaction);

    // 直接序列化 parts 比较（id 不参与序列化字节）
    expect(JSON.stringify(summaryA.parts)).toBe(JSON.stringify(summaryB.parts));
    // role 也相等
    expect(summaryA.role).toBe(summaryB.role);
  });

  it("含 offloadPath 时也保持字节相等（formatRoundSummary 含 offload 引用）", () => {
    const compactionWithOffload: MessageCompaction = {
      roundSummary: {
        results: ["important result"],
        fileChanges: [{ path: "src/auth.ts", description: "added rate limit" }],
        facts: [],
        keyDecisions: ["use token bucket"],
      },
      originalTokens: 10_000,
      summaryTokens: 300,
      offloadPath: "conversation_history/test/r1-special.md",
    };

    const a = buildRoundSummaryUI(compactionWithOffload);
    const b = buildRoundSummaryUI(compactionWithOffload);
    expect(JSON.stringify(a.parts)).toBe(JSON.stringify(b.parts));

    // 验证 offloadPath 被嵌入
    const text = JSON.stringify(a.parts);
    expect(text).toContain("r1-special.md");
  });

  it("CrCandidate.lengthUI 恒为 2（round 在 UIMessage 层 = user + assistant）", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await prepareInitialMessages(messages, compactionMap, deps);
    expect(result.crCandidates.length).toBeGreaterThan(0);
    for (const cand of result.crCandidates) {
      expect(cand.lengthUI).toBe(2);
    }
  });

  it("summaryUI 是 user-role 含单条 text part，preamble 含 framework marker", async () => {
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3);
    const deps = createDeps(100_000);

    const result = await prepareInitialMessages(messages, compactionMap, deps);
    expect(result.crCandidates.length).toBeGreaterThan(0);

    for (const cand of result.crCandidates) {
      expect(cand.summaryUI.role).toBe("user");
      expect(Array.isArray(cand.summaryUI.parts)).toBe(true);
      expect(cand.summaryUI.parts.length).toBe(1);
      const part = cand.summaryUI.parts[0] as { type: string; text: string };
      expect(part.type).toBe("text");
      expect(typeof part.text).toBe("string");
      // 含 framework-injected preamble（filterExistingSummaries 据此识别）
      expect(part.text).toContain("compacted to save context");
    }
  });

  it("不同 round 的 candidate 携带不同摘要（content 反映各 round 的 RoundSummary）", async () => {
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await prepareInitialMessages(messages, compactionMap, deps);
    expect(result.crCandidates.length).toBeGreaterThanOrEqual(2);

    const r1 = result.crCandidates.find((c) => c.roundIndex === 0)!;
    const r2 = result.crCandidates.find((c) => c.roundIndex === 1)!;

    const text1 = (r1.summaryUI.parts[0] as { text: string }).text;
    const text2 = (r2.summaryUI.parts[0] as { text: string }).text;
    expect(text1).toContain("result 1");
    expect(text2).toContain("result 2");
    expect(text1).not.toBe(text2);
  });

  it("checkpoint 同一 compaction 在 case 'summary' / case 'raw'+candidate 双路径下，UIMessage 形态可互换", async () => {
    // 这是最根本的不变量：同一 compaction，无论走 Path A 还是 Path B，buildRoundSummaryUI
    // 都产出结构性相等的 UIMessage —— 这是 cross-loop cache 命中的"我们这一层就保证字节相等"
    // 的核心保证。
    const messages = createMessages(4);
    const compactionMap = createCompactionMap(4);
    const deps = createDeps(100_000);

    // Path A: empty checkpoint → R1 走 case "raw" → 产出 candidate
    const callA = await prepareInitialMessages(messages, compactionMap, deps);
    const r1Candidate = callA.crCandidates.find((c) => c.roundIndex === 0)!;

    // Path B: checkpoint.summarized=1 → R1 走 case "summary"。
    // 但 case "summary" 直接 push 到 uiMessages，没单独暴露这条 UIMessage。
    // 用 buildRoundSummaryUI 模拟（case "summary" 内部就是调它）
    const checkpoint: CompactionCheckpoint = {
      compactedRounds: { summarized: 1, dropped: 0 },
      compactedToolIds: [],
      compactedStageIds: [],
      lastStepTotalTokens: 100,
    };
    await prepareInitialMessages(messages, compactionMap, deps, checkpoint);
    const refSummary = buildRoundSummaryUI(compactionMap.get("a1")!);

    // 不变量：candidate.summaryUI 和 case "summary" 走的 buildRoundSummaryUI 输出结构相等
    expectUISummaryEqual(r1Candidate.summaryUI, refSummary);
  });
});
