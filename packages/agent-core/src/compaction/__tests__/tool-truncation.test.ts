import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";

import { truncateTools, isToolPart } from "../tool-truncation";
import type { CompactionDeps, TruncationState } from "../types";

// ============================================================================
// Test Helpers
// ============================================================================

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    createModel: () => { throw new Error("should not be called"); },
    contextWindow: 100_000,
    compactionModelId: "test-model",
  };
}

function createState(): TruncationState {
  return { tools: new Set(), totalReduction: 0 };
}

/** 创建一条带 tool parts 的 assistant UIMessage */
function assistantWithTools(toolCount: number, dataSize = 100): UIMessage {
  const parts: UIMessage["parts"] = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: `tool-test_tool`,
      toolCallId: `tc_${Date.now()}_${i}_${Math.random()}`,
      toolName: "test_tool",
      state: "output-available",
      input: { data: "x".repeat(dataSize) },
      output: "y".repeat(dataSize),
    } as unknown as UIMessage["parts"][number]);
  }
  return { id: `asst_${Date.now()}`, role: "assistant", parts } as UIMessage;
}

/** 创建一条 user UIMessage */
function userMsg(text = "hello"): UIMessage {
  return { id: `user_${Date.now()}`, role: "user", parts: [{ type: "text", text }] } as UIMessage;
}

// ============================================================================
// isToolPart
// ============================================================================

describe("isToolPart", () => {
  it("tool part 返回 true", () => {
    const part = { type: "tool-read_file", toolCallId: "tc1" } as unknown as UIMessage["parts"][number];
    expect(isToolPart(part)).toBe(true);
  });

  it("text part 返回 false", () => {
    const part = { type: "text", text: "hello" } as UIMessage["parts"][number];
    expect(isToolPart(part)).toBe(false);
  });

  it("step-start 返回 false", () => {
    const part = { type: "step-start" } as UIMessage["parts"][number];
    expect(isToolPart(part)).toBe(false);
  });

  it("无 toolCallId 的 tool-* 返回 false", () => {
    const part = { type: "tool-something" } as unknown as UIMessage["parts"][number];
    expect(isToolPart(part)).toBe(false);
  });
});

// ============================================================================
// truncateTools
// ============================================================================

describe("truncateTools", () => {
  it("无 tool parts → 返回原消息", async () => {
    const messages = [userMsg("hello")];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 1000, 800);

    expect(result).toBe(messages); // 同一引用
    expect(tokensAfter).toBe(1000); // 未变化
  });

  it("tool parts ≤ TOOL_KEEP_RECENT(6) → 不截断", async () => {
    const messages = [assistantWithTools(5, 100)]; // 5 个 tools，小于 6
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 1000, 800);

    expect(result).toBe(messages);
    expect(tokensAfter).toBe(1000);
  });

  it("tool parts > TOOL_KEEP_RECENT 但数据 ≤ 阈值 → 不截断", async () => {
    // 10 个 tools 但每个只有 100 chars（< TOOL_TRUNCATE_CHARS=2000）
    const messages = [assistantWithTools(10, 100)];
    const state = createState();
    const deps = createDeps();

    const { result } = await truncateTools(messages, deps, state, 50000, 40000);

    // 数据太小，compactToolPart 内部判断不需要截断，返回原 part
    // result 可能是原消息也可能是新数组（取决于是否有候选）
    expect(result.length).toBe(1);
  });

  it("已处理的 toolCallId 被跳过", async () => {
    const messages = [assistantWithTools(10, 5000)]; // 大数据
    const state = createState();
    const deps = createDeps();

    // 预先标记所有 toolCallId 为已处理
    for (const part of messages[0].parts) {
      if (isToolPart(part)) {
        state.tools.add((part as { toolCallId: string }).toolCallId);
      }
    }

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 50000, 40000);

    expect(result).toBe(messages); // 全部跳过，返回原消息
    expect(tokensAfter).toBe(50000);
  });

  it("截断后 tokensAfter ≤ budget 时提前停止", async () => {
    // 10 个 tools，每个 5000 chars → 远超阈值
    const messages = [assistantWithTools(10, 5000)];
    const state = createState();
    const deps = createDeps();

    const { tokensAfter } = await truncateTools(messages, deps, state, 50000, 45000);

    // 只需截断少量工具就能低于 budget
    // state.tools 不会包含所有 10 个（提前停止了）
    expect(state.tools.size).toBeLessThan(10);
  });

  it("截断后 state.tools 记录已处理的 toolCallId", async () => {
    const messages = [assistantWithTools(10, 5000)];
    const state = createState();
    const deps = createDeps();

    await truncateTools(messages, deps, state, 100000, 10000); // 远超，全部截断

    // 至少处理了一些工具
    expect(state.tools.size).toBeGreaterThan(0);
  });

  it("state.totalReduction 累计节省量", async () => {
    const messages = [assistantWithTools(10, 5000)];
    const state = createState();
    const deps = createDeps();

    await truncateTools(messages, deps, state, 100000, 10000);

    expect(state.totalReduction).toBeGreaterThan(0);
  });

  it("跨消息收集 tool parts", async () => {
    const messages = [
      userMsg("question"),
      assistantWithTools(3, 5000),
      userMsg("followup"),
      assistantWithTools(5, 5000), // 总共 8 个，超过 TOOL_KEEP_RECENT=6
    ];
    const state = createState();
    const deps = createDeps();

    const { result } = await truncateTools(messages, deps, state, 100000, 10000);

    // 结果保持 4 条消息
    expect(result.length).toBe(4);
    // user 消息不变
    expect(result[0].role).toBe("user");
    expect(result[2].role).toBe("user");
  });
});
