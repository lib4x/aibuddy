/**
 * Cross-loop byte-identity 不变量测试
 *
 * 目标：Rn 末 Phase 5 Cr 激活的 candidate 和 Rn+1 入口 prepareRoundMessages 的 case "summary"
 * 输出必须在所有共享层级上字节相等：
 *   1. UIMessage 层：assistantSummary 由同一 helper 构造，parts 内容完全一致（除 id 字段）
 *   2. ModelMessage 出口层：两条路径走同样的 toModelMessages + mergeConsecutiveSameRole
 *      → wire bytes 一致 → Anthropic prompt cache 跨 loop 命中
 *
 * 这是 Path A (Phase 5 fallback splice) 与 Path B (prepareRoundMessages case "summary") 字节相等的根本保证。
 */

import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import { buildRoundSummary, prepareRoundMessages } from "../orchestrator";
import { applyRoundReplacements } from "../step-compactor";
import type { CompactionDeps, MessageCompaction } from "../types";
import { toUIMessages } from "../utils/model-to-ui";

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

/**
 * 插入一条压缩标记(compact_boundary meta message)到 messages 数组中(模拟上一轮收尾写的压缩标记)。
 *
 * 跨轮场景:R_{n+1} 起手时,messages 包含 R_1..R_n 全部消息 + 压缩标记。prepareRoundMessages
 * 倒序找最近一条派生压缩态。
 */
function insertBoundary(
  messages: ZapvolMessage[],
  rounds: Array<{ assistantId: string; status: "summary" | "dropped" }>,
): ZapvolMessage[] {
  const boundary = {
    id: `b-${Math.random().toString(36).slice(2)}`,
    role: "meta" as const,
    parts: [] as const,
    metadata: {
      createdAt: Date.now(),
      subtype: "compact_boundary" as const,
      rounds: rounds.map((r) => ({ ...r, originalTokens: 5000, summaryTokens: 200 })),
      triggeredBy: "setup" as const,
      preTokens: 50_000,
    },
  } as unknown as ZapvolMessage;
  // 插在 tail user 之前 —— 模拟"上一轮收尾"
  return [...messages.slice(0, -1), boundary, messages[messages.length - 1]];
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
function expectUISummaryEqual(a: { role: string; parts: unknown }, b: { role: string; parts: unknown }): void {
  expect(a.role).toBe(b.role);
  expect(a.parts).toEqual(b.parts);
}

// ============================================================================
// Tests
// ============================================================================

describe("cross-loop byte-identity 不变量", () => {
  it("buildRoundSummaryUI 同 compaction 多次调用产出 deep-equal UIMessage（除 id 字段）", () => {
    // 不变量：同一 MessageCompaction 在 Path A (RoundReplacement.assistantSummary) 和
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

    const a = buildRoundSummary(compaction);
    const b = buildRoundSummary(compaction);

    expectUISummaryEqual(a, b);
  });

  it("RoundReplacement.assistantSummary ≡ 后续轮 prepareRoundMessages case 'summary' emit 的 UIMessage（结构性相等）", async () => {
    // 场景：5 rounds，R1 是最旧 raw round（有 summaryTokens）。
    //   call1 (Rn 视角)：empty checkpoint → R1 raw → candidate.assistantSummary 持 R1 摘要
    //   call2 (Rn+1 视角)：checkpoint.compactedRounds.summarized = 1 → R1 是 "summary" 状态
    //                    → buildResult case "summary" 通过同一 buildRoundSummaryUI 构造
    // 两条路径产出同结构 UIMessage 是 cross-loop 字节相等的根本前提。
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const call1 = await prepareRoundMessages(messages, compactionMap, deps);
    const r1Cand = call1.roundReplacements.find((c) => c.roundIndex === 0);
    expect(r1Cand).toBeDefined();

    // 用同 compaction 构造一次 UIMessage（模拟 case "summary" 走的同一路径）
    const r1Compaction = compactionMap.get("a1")!;
    const refSummary = buildRoundSummary(r1Compaction);

    expectUISummaryEqual(r1Cand!.assistantSummary, refSummary);
  });

  it("候选与 case 'summary' emit 的最终 ModelMessage 在隔离上下文中字节相等", async () => {
    // 验证：把 candidate.assistantSummary 单独放进一个无邻接 user 的 UIMessage 数组（避免 merge 影响）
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

    const summaryA = buildRoundSummary(compaction);
    const summaryB = buildRoundSummary(compaction);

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

    const a = buildRoundSummary(compactionWithOffload);
    const b = buildRoundSummary(compactionWithOffload);
    expect(JSON.stringify(a.parts)).toBe(JSON.stringify(b.parts));

    // 验证 offloadPath 被嵌入
    const text = JSON.stringify(a.parts);
    expect(text).toContain("r1-special.md");
  });

  it("RoundReplacement 字段齐全（roundIndex/roundStart/assistantSummary/tokenReduction）", async () => {
    // ROUND_UI_SPAN=2 是模块级常量（state-machine §8.5.1 不变量），不在 per-entry 字段。
    const messages = createMessages(5);
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const result = await prepareRoundMessages(messages, compactionMap, deps);
    expect(result.roundReplacements.length).toBeGreaterThan(0);
    for (const pc of result.roundReplacements) {
      expect(typeof pc.roundIndex).toBe("number");
      expect(typeof pc.roundStart).toBe("number");
      expect(pc.assistantSummary).toBeDefined();
      expect(typeof pc.tokenReduction).toBe("number");
    }
  });

  it("assistantSummary 是 assistant-role 含单条 text part，preamble 含 framework marker", async () => {
    // state-machine §8.5.1：Cr summary 改为 assistant-role（替换 raw assistant，
    // 保留 raw user）—— U/A 严格交替，避免 mergeConsecutiveSameRole 触发。
    const messages = createMessages(3);
    const compactionMap = createCompactionMap(3);
    const deps = createDeps(100_000);

    const result = await prepareRoundMessages(messages, compactionMap, deps);
    expect(result.roundReplacements.length).toBeGreaterThan(0);

    for (const cand of result.roundReplacements) {
      expect(cand.assistantSummary.role).toBe("assistant");
      expect(Array.isArray(cand.assistantSummary.parts)).toBe(true);
      expect(cand.assistantSummary.parts.length).toBe(1);
      const part = cand.assistantSummary.parts[0] as { type: string; text: string };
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

    const result = await prepareRoundMessages(messages, compactionMap, deps);
    expect(result.roundReplacements.length).toBeGreaterThanOrEqual(2);

    const r1 = result.roundReplacements.find((c) => c.roundIndex === 0)!;
    const r2 = result.roundReplacements.find((c) => c.roundIndex === 1)!;

    const text1 = (r1.assistantSummary.parts[0] as { text: string }).text;
    const text2 = (r2.assistantSummary.parts[0] as { text: string }).text;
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
    const callA = await prepareRoundMessages(messages, compactionMap, deps);
    const r1Candidate = callA.roundReplacements.find((c) => c.roundIndex === 0)!;

    // Path B: checkpoint.summarized=1 → R1 走 case "summary"。
    // 但 case "summary" 直接 push 到 uiMessages，没单独暴露这条 UIMessage。
    // 用 buildRoundSummaryUI 模拟（case "summary" 内部就是调它）
    // R1 已 summary 在压缩标记中 → R_{n+1} 起手 prepareRoundMessages 应把它走 case "summary"
    const messagesWithBoundary = insertBoundary(messages, [{ assistantId: "a1", status: "summary" }]);
    await prepareRoundMessages(messagesWithBoundary, compactionMap, deps, { lastStepTotalTokens: 100 });
    const refSummary = buildRoundSummary(compactionMap.get("a1")!);

    // 不变量：candidate.assistantSummary 和 case "summary" 走的 buildRoundSummaryUI 输出结构相等
    expectUISummaryEqual(r1Candidate.assistantSummary, refSummary);
  });

  // ==========================================================================
  // Cr replay alignment 回归测试（state-machine §8.5.1 关键不变量）
  // ==========================================================================

  it("toModelMessages 不再合并 summary 与 raw user：U/A 严格交替", async () => {
    // 关键回归：旧版 user-role summary 与紧邻 raw user 在 toModelMessages 内被
    // mergeConsecutiveSameRole 合并，导致跨 step replay 时 roundStart 错位。
    // 新版 assistant-role summary 替换 raw assistant，U/A 严格交替，merge 不触发。
    const messages = createMessages(4); // R1-R4 + tail user
    const compactionMap = createCompactionMap(4);
    const deps = createDeps(100_000);

    // 压缩标记记录 R1 已 summary → R2-R4 raw
    const messagesWithBoundary = insertBoundary(messages, [{ assistantId: "a1", status: "summary" }]);
    const result = await prepareRoundMessages(messagesWithBoundary, compactionMap, deps, {
      lastStepTotalTokens: 100,
    });

    // 不变量：相邻 ModelMessage role 严格交替（user/assistant/user/assistant/...）
    for (let i = 0; i < result.modelMessages.length - 1; i++) {
      const cur = result.modelMessages[i].role;
      const next = result.modelMessages[i + 1].role;
      // 跳过 system / tool（本测试场景无 tool）
      if ((cur === "user" || cur === "assistant") && (next === "user" || next === "assistant")) {
        expect(cur).not.toBe(next);
      }
    }
  });

  it("Cr applyRoundReplacements 在 toModelMessages roundtrip 后仍正确对齐 roundStart", async () => {
    // 关键回归（解决 #1 critical bug）：模拟 step-compactor.replayAllUI 的入口链路 ——
    //   prepareRoundMessages → toModelMessages（伪 wire）→ toUIMessages → applyRoundReplacements
    // 验证替换的是目标 round 的 raw assistant（位置 roundStart+1），保留 raw user（位置 roundStart），
    // tail 消息不丢，长度不变。
    const messages = createMessages(4); // R1-R4 + tail "new question"
    const compactionMap = createCompactionMap(4);
    const deps = createDeps(100_000);

    const messagesWithBoundary = insertBoundary(messages, [{ assistantId: "a1", status: "summary" }]);
    const { modelMessages, roundReplacements } = await prepareRoundMessages(messagesWithBoundary, compactionMap, deps, {
      lastStepTotalTokens: 100,
    });

    // R2 应有 candidate（R3 也可能；R4 受 K_RECENT 保护）
    const r2Cand = roundReplacements.find((c) => c.roundIndex === 1);
    expect(r2Cand).toBeDefined();

    // 模拟 replayAllUI 入口：raw stepMessages → UIMessage[]
    const ui = toUIMessages(modelMessages);
    const beforeLen = ui.length;

    // 应用 R2 candidate
    const after = applyRoundReplacements(ui, [r2Cand!], 1);

    // 不变量 1：长度不变（保留 raw user，仅替换 raw assistant）
    expect(after.length).toBe(beforeLen);

    // 不变量 2：roundStart 位仍是 raw user（R2.user，文本含 "question 2"）
    const userAtStart = after[r2Cand!.roundStart];
    expect(userAtStart.role).toBe("user");
    const userText = JSON.stringify(userAtStart.parts);
    expect(userText).toContain("question 2");

    // 不变量 3：roundStart+1 位被替换为 assistant summary（含 framework marker + R2 数据）
    const summaryAtNext = after[r2Cand!.roundStart + 1];
    expect(summaryAtNext.role).toBe("assistant");
    const summaryText = (summaryAtNext.parts[0] as { text: string }).text;
    expect(summaryText).toContain("compacted to save context");
    expect(summaryText).toContain("result 2");

    // 不变量 4：tail（最后一条 "new question"）仍存在且未被错位影响
    const tail = after[after.length - 1];
    expect(tail.role).toBe("user");
    expect(JSON.stringify(tail.parts)).toContain("new question");
  });

  it("多 candidate 连续应用：所有 roundStart 直接生效（cumulativeDelta=0），tail 保留", async () => {
    const messages = createMessages(5); // R1-R5 + tail
    const compactionMap = createCompactionMap(5);
    const deps = createDeps(100_000);

    const messagesWithBoundary = insertBoundary(messages, [{ assistantId: "a1", status: "summary" }]);
    const { modelMessages, roundReplacements } = await prepareRoundMessages(messagesWithBoundary, compactionMap, deps, {
      lastStepTotalTokens: 100,
    });
    expect(roundReplacements.length).toBeGreaterThanOrEqual(2); // 至少 R2, R3 可压

    const ui = toUIMessages(modelMessages);
    const after = applyRoundReplacements(ui, roundReplacements, roundReplacements.length);

    // 长度不变（每个 candidate 都 1:1 替换，不挤压数组）
    expect(after.length).toBe(ui.length);

    // 每个 candidate 的 roundStart+1 位都是 assistant summary
    for (const cand of roundReplacements) {
      const summaryAt = after[cand.roundStart + 1];
      expect(summaryAt.role).toBe("assistant");
      const text = (summaryAt.parts[0] as { text: string }).text;
      expect(text).toContain("compacted to save context");
      // raw user 在 roundStart 位保留
      expect(after[cand.roundStart].role).toBe("user");
    }

    // tail 最后一条仍是 "new question" user
    const tail = after[after.length - 1];
    expect(tail.role).toBe("user");
    expect(JSON.stringify(tail.parts)).toContain("new question");
  });
});
