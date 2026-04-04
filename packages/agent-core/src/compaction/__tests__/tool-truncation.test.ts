import { isToolUIPart } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import { truncateTools } from "../tool-truncation";
import type { CompactionDeps, TruncationState } from "../types";

// ============================================================================
// Test Helpers
// ============================================================================

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    createModel: () => {
      throw new Error("should not be called");
    },
    contextWindow: 100_000,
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

function createState(): TruncationState {
  return { tools: new Set(), totalReduction: 0 };
}

/** 创建一条带 tool parts 的 assistant ZapvolMessage */
function assistantWithTools(toolCount: number, dataSize = 100): ZapvolMessage {
  const parts: ZapvolMessage["parts"] = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: `tool-test_tool`,
      toolCallId: `tc_${Date.now()}_${i}_${Math.random()}`,
      toolName: "test_tool",
      state: "output-available",
      input: { data: "x".repeat(dataSize) },
      output: "y".repeat(dataSize),
    } as unknown as ZapvolMessage["parts"][number]);
  }
  return { id: `asst_${Date.now()}`, role: "assistant", parts } as ZapvolMessage;
}

/** 创建一条 user ZapvolMessage */
function userMsg(text = "hello"): ZapvolMessage {
  return { id: `user_${Date.now()}`, role: "user", parts: [{ type: "text", text }] } as ZapvolMessage;
}

// ============================================================================
// isToolUIPart (AI SDK)
// ============================================================================

describe("isToolUIPart", () => {
  it("tool part 返回 true", () => {
    const part = {
      type: "tool-read_file",
      toolCallId: "tc1",
      state: "input-available",
      input: {},
    } as unknown as ZapvolMessage["parts"][number];
    expect(isToolUIPart(part)).toBe(true);
  });

  it("dynamic-tool part 返回 true", () => {
    const part = {
      type: "dynamic-tool",
      toolCallId: "tc1",
      toolName: "some_tool",
      state: "input-available",
      input: {},
    } as unknown as ZapvolMessage["parts"][number];
    expect(isToolUIPart(part)).toBe(true);
  });

  it("text part 返回 false", () => {
    const part = { type: "text", text: "hello" } as ZapvolMessage["parts"][number];
    expect(isToolUIPart(part)).toBe(false);
  });

  it("step-start 返回 false", () => {
    const part = { type: "step-start" } as ZapvolMessage["parts"][number];
    expect(isToolUIPart(part)).toBe(false);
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
      if (isToolUIPart(part)) {
        state.tools.add(part.toolCallId);
      }
    }

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 50000, 40000);

    expect(result).toBe(messages); // 全部跳过，返回原消息
    expect(tokensAfter).toBe(50000);
  });

  it("无 compact 定义的工具不压缩，保持原样", async () => {
    // test_tool 没有注册 compactor，即使数据超大也不应截断
    const messages = [assistantWithTools(10, 5000)];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 100000, 10000);

    // 无压缩发生，返回原消息
    expect(result).toBe(messages);
    expect(tokensAfter).toBe(100000);
    expect(state.tools.size).toBe(0);
    expect(state.totalReduction).toBe(0);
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
