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

  it("tools 总体积在 keepBudget 内 → 全部被保护，不截断", async () => {
    // budget=800 tokens，keepBudgetChars = 800 × 0.3 × 4 = 960 chars
    // 5 个 tools × 100 chars × 2（input+output 各 100）= 1000 chars，略超但无 compact 钩子
    const messages = [assistantWithTools(5, 100)];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await truncateTools(messages, deps, state, 1000, 800);

    // test_tool 没有 compact 钩子，默认兜底当前返回 undefined 不压缩
    expect(result).toBe(messages);
    expect(tokensAfter).toBe(1000);
  });

  it("tools 总量虽大但无 compact 钩子 → 默认兜底不压缩（占位行为）", async () => {
    const messages = [assistantWithTools(10, 100)];
    const state = createState();
    const deps = createDeps();

    const { result } = await truncateTools(messages, deps, state, 50000, 40000);

    // 占位期默认兜底返回 undefined，与"无钩子"等价 → 不压缩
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
      assistantWithTools(5, 5000), // 跨两条 assistant，共 8 个大工具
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
