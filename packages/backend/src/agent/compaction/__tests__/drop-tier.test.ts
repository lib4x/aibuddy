import { describe, expect, it } from "vitest";

import {
  ContextLengthError,
  CONTEXT_LENGTH_CODE,
  describeContextLength,
  isContextLengthError,
} from "../tiers/drop";
import { makeRoundDropPlaceholder } from "../tiers/round";
import { makeDropLinearPlaceholder, makeDropStageSummary } from "../tiers/segment";
import { makeDropToolCacheEntry } from "../tiers/tool";
import type { StageGroup } from "../types";

function makeGroup(parts: StageGroup["parts"], todoContent = "test goal"): StageGroup {
  return {
    displayTodo: { id: "td_1", content: todoContent, status: "done" },
    anchorToolCallId: "anchor",
    parts,
    startPartIndex: 0,
    completed: true,
    todos: [],
  };
}

function toolPart(toolName: string, toolCallId: string): StageGroup["parts"][number] {
  return {
    type: `tool-${toolName}`,
    toolCallId,
    state: "output-available",
    input: {},
    output: "result",
  } as unknown as StageGroup["parts"][number];
}

function textPart(text: string): StageGroup["parts"][number] {
  return { type: "text", text } as StageGroup["parts"][number];
}

describe("makeDropStageSummary — D1 drop placeholder", () => {
  it("含 [STAGE DROPPED] 标记，让 agent 识别为占位", () => {
    const group = makeGroup([toolPart("read_file", "tc_1"), toolPart("grep", "tc_2")]);
    const result = makeDropStageSummary(group);

    expect(result.stageGoal).toContain("[STAGE DROPPED]");
  });

  it("含 stage 的 displayTodo content（agent 知道是哪个阶段）", () => {
    const group = makeGroup([toolPart("read_file", "tc_1")], "implement auth refactor");
    const result = makeDropStageSummary(group);

    expect(result.stageGoal).toContain("implement auth refactor");
  });

  it("列出 tool 名称 + 数量统计", () => {
    const parts = [
      toolPart("read_file", "tc_1"),
      toolPart("read_file", "tc_2"),
      toolPart("grep", "tc_3"),
    ];
    const group = makeGroup(parts);
    const result = makeDropStageSummary(group);

    expect(result.stageGoal).toContain("2× read_file");
    expect(result.stageGoal).toContain("1× grep");
  });

  it("提示 read_file({toolCallId}.json) 恢复路径", () => {
    const group = makeGroup([toolPart("read_file", "tc_1")]);
    const result = makeDropStageSummary(group);

    expect(result.stageGoal.toLowerCase()).toContain("read_file");
    expect(result.stageGoal).toContain(".compact.json");
  });

  it("空 results / fileChanges / keyDecisions（合法 StageSummary shape，无虚假内容）", () => {
    const group = makeGroup([toolPart("read_file", "tc_1")]);
    const result = makeDropStageSummary(group);

    expect(result.results).toEqual([]);
    expect(result.fileChanges).toEqual([]);
    expect(result.keyDecisions).toEqual([]);
  });

  it("无 tool parts（仅 text）→ stats 为 'no tool calls'", () => {
    const group = makeGroup([textPart("just thinking out loud")]);
    const result = makeDropStageSummary(group);

    expect(result.stageGoal).toContain("0 tool calls");
    expect(result.stageGoal).toContain("no tool calls");
  });

  it("混合 tool + text → 仅统计 tool", () => {
    const group = makeGroup([
      textPart("plan"),
      toolPart("read_file", "tc_1"),
      textPart("comment"),
      toolPart("write_file", "tc_2"),
    ]);
    const result = makeDropStageSummary(group);

    expect(result.stageGoal).toContain("2 tool calls");
    expect(result.stageGoal).toContain("1× read_file");
    expect(result.stageGoal).toContain("1× write_file");
  });

  it("返回值是合法的 StageSummary shape（4 字段齐全）", () => {
    const group = makeGroup([toolPart("read_file", "tc_1")]);
    const result = makeDropStageSummary(group);

    // shape 完整：可以无歧义注入 cached.set + writeStageCache
    expect(result).toHaveProperty("stageGoal");
    expect(result).toHaveProperty("results");
    expect(result).toHaveProperty("fileChanges");
    expect(result).toHaveProperty("keyDecisions");
    expect(typeof result.stageGoal).toBe("string");
    expect(Array.isArray(result.results)).toBe(true);
    expect(Array.isArray(result.fileChanges)).toBe(true);
    expect(Array.isArray(result.keyDecisions)).toBe(true);
  });
});

// ============================================================================
// makeRoundDropPlaceholder
// ============================================================================

describe("makeRoundDropPlaceholder — Cr drop placeholder", () => {
  it("返回 assistant-role UIMessage 含 [ROUND DROPPED] 标记（state-machine §8.5.1）", () => {
    const result = makeRoundDropPlaceholder(2, "/offload/round_2.json");

    expect(result.role).toBe("assistant");
    expect(result.id).toContain("cr_drop_2");
    expect(result.parts.length).toBe(1);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("[ROUND DROPPED]");
  });

  it("含 round 索引的人类友好引用（R_{idx+1}）", () => {
    const result = makeRoundDropPlaceholder(0);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("R_1"); // idx 0 → R_1
  });

  it("有 offloadPath → 显式 read_file 提示", () => {
    const result = makeRoundDropPlaceholder(3, "/offload/round_3.json");
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain('read_file("/offload/round_3.json")');
  });

  it("无 offloadPath → 标注内容不可用", () => {
    const result = makeRoundDropPlaceholder(3);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("Original content unavailable");
  });

  it("system-reminder 包裹（与 stage drop placeholder 保持格式一致）", () => {
    const result = makeRoundDropPlaceholder(1);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("<system-reminder>");
    expect(part.text).toContain("</system-reminder>");
  });
});

// ============================================================================
// ContextLengthError（D2）
// ============================================================================

describe("ContextLengthError — D2 硬失败", () => {
  it("是 Error 子类，可被 instanceof 识别", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ContextLengthError);
    expect(err.name).toBe("ContextLengthError");
  });

  it("保留三个数字 attribute（estimatedTokens / budget / target）", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    expect(err.estimatedTokens).toBe(50000);
    expect(err.budget).toBe(35400);
    expect(err.target).toBe(30090);
  });

  it("message 含数字，便于诊断", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    expect(err.message).toContain("50000");
    expect(err.message).toContain("35400");
    expect(err.message).toContain("30090");
  });
});

// ============================================================================
// makeDropLinearPlaceholder — Cs linear cutoff D1 placeholder
// ============================================================================

describe("makeDropLinearPlaceholder — Cs linear cutoff drop placeholder", () => {
  it("返回 user-role UIMessage 含 [LINEAR DROPPED] 标记", () => {
    const result = makeDropLinearPlaceholder(12, "/offload/conversation_history/task1.md");
    expect(result.role).toBe("user");
    expect(result.parts.length).toBe(1);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.type).toBe("text");
    expect(part.text).toContain("[LINEAR DROPPED]");
  });

  it("列出被合并的消息条数", () => {
    const result = makeDropLinearPlaceholder(7, "/path/x.md");
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("7 earlier messages");
  });

  it("有 offloadPath → 显式 read_file 提示", () => {
    const result = makeDropLinearPlaceholder(5, "/offload/x.md");
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain('read_file("/offload/x.md")');
  });

  it("offloadPath=null（落盘失败）→ 标注内容不可用", () => {
    const result = makeDropLinearPlaceholder(5, null);
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("Original content unavailable");
    expect(part.text).toContain("offload write failed");
  });

  it("system-reminder 包裹（与其他 drop placeholder 格式一致）", () => {
    const result = makeDropLinearPlaceholder(3, "/x.md");
    const part = result.parts[0] as { type: string; text: string };
    expect(part.text).toContain("<system-reminder>");
    expect(part.text).toContain("</system-reminder>");
  });
});

// ============================================================================
// isContextLengthError / describeContextLength（P0 主循环识别助手）
// ============================================================================

describe("isContextLengthError — 类型守卫", () => {
  it("ContextLengthError → true", () => {
    expect(isContextLengthError(new ContextLengthError(50000, 35400, 30090))).toBe(true);
  });

  it("普通 Error → false", () => {
    expect(isContextLengthError(new Error("oops"))).toBe(false);
    expect(isContextLengthError(new TypeError("nope"))).toBe(false);
  });

  it("非 Error 值 → false（string / null / undefined / object）", () => {
    expect(isContextLengthError("Context length exceeded: ...")).toBe(false);
    expect(isContextLengthError(null)).toBe(false);
    expect(isContextLengthError(undefined)).toBe(false);
    expect(isContextLengthError({ name: "ContextLengthError" })).toBe(false);
  });
});

describe("describeContextLength — 转结构化描述", () => {
  it("含固定 code = context_length_exceeded（对齐 OpenAI / Anthropic 工业惯例）", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    const desc = describeContextLength(err);
    expect(desc.code).toBe(CONTEXT_LENGTH_CODE);
    expect(desc.code).toBe("context_length_exceeded");
  });

  it("logContext 保留三个数字 attribute（不丢诊断信息）", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    const desc = describeContextLength(err);
    expect(desc.logContext).toEqual({
      estimatedTokens: 50000,
      budget: 35400,
      target: 30090,
    });
  });

  it("userMessage 是人话提示，含 budget 数字 + 操作建议", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    const desc = describeContextLength(err);
    expect(desc.userMessage).toContain("50000");
    expect(desc.userMessage).toContain("35400");
    // 包含至少一个可操作建议（新建 task / 切模型 / 简化）
    expect(desc.userMessage.toLowerCase()).toMatch(/new task|larger.*context|simplif/);
  });
});

// ============================================================================
// makeDropToolCacheEntry — D1 顶层 expandWithDrop 缓存条目
// ============================================================================

describe("makeDropToolCacheEntry — 工具部件 drop 缓存", () => {
  it("input + output 都有 _truncated/_dropped marker（agent 推理时识别非真实数据）", () => {
    const entry = makeDropToolCacheEntry("tc_1", "/offload/tc_1.json");
    expect(entry.input._truncated).toBe(true);
    expect(entry.output._dropped).toBe(true);
  });

  it("有 offloadPath → _offloadPath 字段保留 + recovery 提示含 read_file", () => {
    const entry = makeDropToolCacheEntry("tc_1", "/offload/tc_1.json");
    expect(entry._offloadPath).toBe("/offload/tc_1.json");
    expect(entry.input._summary).toContain('read_file("/offload/tc_1.json")');
    expect(entry.output._summary).toContain('read_file("/offload/tc_1.json")');
  });

  it("offloadPath=null（落盘失败）→ 标注 unavailable + 不输出 _offloadPath", () => {
    const entry = makeDropToolCacheEntry("tc_1", null);
    expect(entry._offloadPath).toBeUndefined();
    expect(entry.input._summary).toContain("Original tool data unavailable");
    expect(entry.output._summary).toContain("Original tool data unavailable");
  });

  it("output _summary 含 toolCallId（agent 知道哪个 tool 被 drop）", () => {
    const entry = makeDropToolCacheEntry("tc_abc123", null);
    expect(entry.output._summary).toContain("tc_abc123");
  });
});
