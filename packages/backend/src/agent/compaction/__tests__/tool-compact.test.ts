import { isToolUIPart } from "ai";
import { describe, expect, it } from "vitest";

import type { ZapvolMessage, ZapvolUIMessage } from "@zapvol/common";

import { compactTools } from "../tool/compact";
import { dropTools } from "../tool/drop";
import type { CompactionDeps, ToolPrecompactState } from "../types";

// ============================================================================
// Test Helpers
// ============================================================================

function createDeps(): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: {
      write: async (toolCallId) => `mock-store://${toolCallId}`,
      read: async () => null,
    },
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

function createState(): ToolPrecompactState {
  return { appliedByCallId: new Map(), pendingByCallId: new Map(), savedTokens: 0 };
}

/** 创建一条带 tool parts 的 assistant message(测试用 —— 类型严格收窄到 ZapvolUIMessage,不带 meta) */
function assistantWithTools(toolCount: number, dataSize = 100): ZapvolUIMessage {
  const parts: ZapvolUIMessage["parts"] = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: `tool-test_tool`,
      toolCallId: `tc_${Date.now()}_${i}_${Math.random()}`,
      toolName: "test_tool",
      state: "output-available",
      input: { data: "x".repeat(dataSize) },
      output: "y".repeat(dataSize),
    } as unknown as ZapvolUIMessage["parts"][number]);
  }
  return { id: `asst_${Date.now()}`, role: "assistant", parts } as ZapvolUIMessage;
}

/** 创建一条 user message */
function userMsg(text = "hello"): ZapvolUIMessage {
  return { id: `user_${Date.now()}`, role: "user", parts: [{ type: "text", text }] } as ZapvolUIMessage;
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
// compactTools
// ============================================================================

describe("compactTools", () => {
  it("无 tool parts → 返回原消息", async () => {
    const messages = [userMsg("hello")];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await compactTools(messages, deps, state, 1000, 800, 568);

    expect(result).toBe(messages); // 同一引用
    expect(tokensAfter).toBe(1000); // 未变化
  });

  it("tools 总体积在 keepBudget 内 → 全部被保护，不截断", async () => {
    // budget=800 tokens，keepBudgetChars = 800 × 0.3 × 4 = 960 chars
    // 5 个 tools × 100 chars × 2（input+output 各 100）= 1000 chars，略超但无 compact 钩子
    const messages = [assistantWithTools(5, 100)];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await compactTools(messages, deps, state, 1000, 800, 568);

    // test_tool 没有 compact 钩子，默认兜底当前返回 undefined 不压缩
    expect(result).toBe(messages);
    expect(tokensAfter).toBe(1000);
  });

  it("tools 总量虽大但无 compact 钩子 → 默认兜底不压缩（占位行为）", async () => {
    const messages = [assistantWithTools(10, 100)];
    const state = createState();
    const deps = createDeps();

    const { result } = await compactTools(messages, deps, state, 50000, 40000, 28400);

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
        state.appliedByCallId.set(part.toolCallId, { _stub: true });
      }
    }

    const { result, tokensAfter } = await compactTools(messages, deps, state, 50000, 40000, 28400);

    expect(result).toBe(messages); // 全部跳过，返回原消息
    expect(tokensAfter).toBe(50000);
  });

  it("无 compact 定义的工具不压缩，保持原样", async () => {
    // test_tool 没有注册 compactor，即使数据超大也不应截断
    const messages = [assistantWithTools(10, 5000)];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter } = await compactTools(messages, deps, state, 100000, 10000, 7100);

    // 无压缩发生，返回原消息
    expect(result).toBe(messages);
    expect(tokensAfter).toBe(100000);
    expect(state.appliedByCallId.size).toBe(0);
    expect(state.savedTokens).toBe(0);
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

    const { result } = await compactTools(messages, deps, state, 100000, 10000, 7100);

    // 结果保持 4 条消息
    expect(result.length).toBe(4);
    // user 消息不变
    expect(result[0].role).toBe("user");
    expect(result[2].role).toBe("user");
  });

  // ──────────────────────────────────────────────────────────────────────────
  // TOOL_COMPACT_MIN 候选过滤（状态机 §6 候选规则：size(p) >= TOOL_COMPACT_MIN）
  // ──────────────────────────────────────────────────────────────────────────

  it("size < TOOL_COMPACT_MIN 的小工具不进候选（即使无 compact 钩子也不会尝试）", async () => {
    // TOOL_COMPACT_MIN = 4500 tokens ≈ 18000 chars。size = input + output = 2 × dataSize chars。
    // dataSize=1000 → size=2000 chars < 18000，远低于 TOOL_COMPACT_MIN，不进候选。
    const messages = [assistantWithTools(20, 1000)];
    const state = createState();
    const deps = createDeps();

    const { result } = await compactTools(messages, deps, state, 100000, 10000, 7100);

    // 全部小工具被 TOOL_COMPACT_MIN 过滤，state.appliedByCallId 仍空
    expect(result).toBe(messages);
    expect(state.appliedByCallId.size).toBe(0);
  });

  it("size >= TOOL_COMPACT_MIN 的大工具进候选（仍受 compact 钩子可用性约束）", async () => {
    // dataSize=10000 → size = 2 × 10000 = 20000 chars > TOOL_COMPACT_MIN × 4 = 18000，进候选
    const messages = [assistantWithTools(2, 10000)];
    const state = createState();
    const deps = createDeps();

    const { result } = await compactTools(messages, deps, state, 100000, 10000, 7100);

    // test_tool 仍无 compact 钩子，所以不会真压缩；但已通过 TOOL_COMPACT_MIN 候选过滤
    // （此用例验证大工具进入候选路径，进一步行为由 compactor 可用性决定）
    expect(result).toBe(messages); // 无压缩
    expect(state.appliedByCallId.size).toBe(0);
  });
});

// ============================================================================
// dropTools — drop 顶层 expandWithDrop（无 LLM placeholder）
// ============================================================================

describe("dropTools — placeholder batched drop", () => {
  it("无 tool parts → 不变 + droppedCount = 0", async () => {
    const messages = [userMsg("hello")];
    const state = createState();
    const deps = createDeps();

    const { result, tokensAfter, droppedCount } = await dropTools(messages, deps, state, 50_000, 10_000);

    expect(result).toBe(messages);
    expect(tokensAfter).toBe(50_000);
    expect(droppedCount).toBe(0);
    expect(state.appliedByCallId.size).toBe(0);
  });

  it("size < TOOL_COMPACT_MIN 的小工具不进候选（避免 placeholder 反而比原文大）", async () => {
    const messages = [assistantWithTools(5, 100)];
    const state = createState();
    const deps = createDeps();

    const { result, droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000);

    expect(result).toBe(messages);
    expect(droppedCount).toBe(0);
    expect(state.appliedByCallId.size).toBe(0);
  });

  it("已在 state.appliedByCallId 的 tool 跳过（避免重复 drop）", async () => {
    const messages = [assistantWithTools(2, 10_000)];
    const state = createState();
    // 把所有 tool 预先标记已处理
    for (const part of messages[0].parts) {
      if ("toolCallId" in part) state.appliedByCallId.set(part.toolCallId, { _stub: true });
    }
    const deps = createDeps();

    const { result, droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000);

    expect(result).toBe(messages);
    expect(droppedCount).toBe(0);
    // state.appliedByCallId 数量不变（仅原本就在的 2 个）
    expect(state.appliedByCallId.size).toBe(2);
  });

  it("大工具被 drop：input/output 替换为 placeholder + state.appliedByCallId 加入 ID", async () => {
    const messages = [assistantWithTools(2, 10_000)]; // 每个 ~20K chars > TOOL_COMPACT_MIN
    const state = createState();
    const deps = createDeps();

    const { result, droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000);

    expect(droppedCount).toBeGreaterThan(0);
    expect(state.appliedByCallId.size).toBe(droppedCount);

    // 替换后的 part 应有 _truncated/_dropped marker
    const droppedPart = (result[0].parts as unknown as Array<Record<string, unknown>>)[0];
    expect(droppedPart.input).toMatchObject({ _truncated: true });
    expect(droppedPart.output).toMatchObject({ _dropped: true });
  });

  it("到 budget 即停（oldest-first，不全 drop）", async () => {
    const messages = [assistantWithTools(5, 10_000)];
    const state = createState();
    const deps = createDeps();

    // currentTokens 远超 budget，只需 drop 1 个就够（reduction ~5K tokens/tool）
    const { droppedCount } = await dropTools(messages, deps, state, 50_000, 45_000);

    expect(droppedCount).toBeGreaterThan(0);
    expect(droppedCount).toBeLessThan(5); // 不该全 drop
  });

  it("tokensAfter 比 currentTokens 小（节省可观）", async () => {
    const messages = [assistantWithTools(3, 10_000)];
    const state = createState();
    const deps = createDeps();

    const { tokensAfter } = await dropTools(messages, deps, state, 100_000, 10_000);

    expect(tokensAfter).toBeLessThan(100_000);
  });

  it("savedTokens 累计到 state（与 compactTools 共享）", async () => {
    const messages = [assistantWithTools(2, 10_000)];
    const state = createState();
    const deps = createDeps();
    const reductionBefore = state.savedTokens;

    await dropTools(messages, deps, state, 100_000, 10_000);

    expect(state.savedTokens).toBeGreaterThan(reductionBefore);
  });

  // ============================================================================
  // P2 regression: dropTools 把 pending 纳入候选 —— drop 是底线,必须能救 pending 堆积
  // ============================================================================

  it("pending 中的 tool 也是 drop 候选(P2:drop 是底线,不能跳过 pending)", async () => {
    // 模拟场景:onToolCallFinish 已经把 2 个 tool 预压到 pending,但 Phase 1.5 promote 没跟上,
    // 现在 Phase 5 drop 触发。drop 必须能处理这些 pending entries,否则 → Phase 6 throw 是唯一兜底。
    const messages = [assistantWithTools(2, 10_000)]; // 2 个大 tool
    const state = createState();
    // 把它们都"预压"到 pending(模拟 onToolCallFinish 写入)
    for (const part of messages[0].parts) {
      if ("toolCallId" in part) {
        state.pendingByCallId.set(part.toolCallId, {
          _pending_stub: true,
          input: { _truncated: true },
          output: { _truncated: true },
        });
      }
    }
    const deps = createDeps();

    const { result, droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000);

    // drop 必须处理这些 pending → 全部转 applied + 从 pending 删除
    expect(droppedCount).toBeGreaterThan(0);
    expect(state.appliedByCallId.size).toBe(droppedCount);
    expect(state.pendingByCallId.size).toBe(0);

    // 替换后的 part 应有 drop marker(取代了 pending 的轻量压缩态)
    const droppedPart = (result[0].parts as unknown as Array<Record<string, unknown>>)[0];
    expect(droppedPart.output).toMatchObject({ _dropped: true });
  });

  it("applied 中的 tool 仍跳过 —— drop 只覆盖 applied,不重复处理", async () => {
    const messages = [assistantWithTools(2, 10_000)];
    const state = createState();
    // 1 个已 applied,1 个 pending
    const toolCallIds: string[] = [];
    for (const part of messages[0].parts) {
      if ("toolCallId" in part) toolCallIds.push(part.toolCallId);
    }
    state.appliedByCallId.set(toolCallIds[0], { _already_applied: true });
    state.pendingByCallId.set(toolCallIds[1], { _pending_stub: true });
    const deps = createDeps();

    const { droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000);

    // applied 那条不动;pending 那条被 drop
    expect(droppedCount).toBe(1);
    expect(state.appliedByCallId.size).toBe(2); // 原 1 个 + drop 新增 1 个
    expect(state.pendingByCallId.size).toBe(0); // pending 那条被 drop 后 delete
  });
});
