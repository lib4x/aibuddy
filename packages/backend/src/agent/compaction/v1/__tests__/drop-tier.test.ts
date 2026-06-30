import { describe, expect, it } from "vitest";

import { CONTEXT_LENGTH_CODE, ContextLengthError, describeContextLength, isContextLengthError } from "../../../errors";
import { makeDropToolCacheEntry } from "../../tool/drop";

// 仅保留 tool drop placeholder (makeDropToolCacheEntry) 和 ContextLengthError(ContextLengthError)。
// makeRoundDropPlaceholder 已删 —— 跨轮 cache replay 路径不存在(v2),turn drop 场景由
// stepCompactor 直接抛 ContextLengthError 兜底。

// ============================================================================
// ContextLengthError
// ============================================================================

describe("ContextLengthError — 硬失败", () => {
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
  it("含固定 code = context_length_exceeded", () => {
    const err = new ContextLengthError(50000, 35400, 30090);
    const desc = describeContextLength(err);
    expect(desc.code).toBe(CONTEXT_LENGTH_CODE);
    expect(desc.code).toBe("context_length_exceeded");
  });

  it("logContext 保留三个数字 attribute", () => {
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
    expect(desc.userMessage.toLowerCase()).toMatch(/new task|larger.*context|simplif/);
  });
});

// ============================================================================
// makeDropToolCacheEntry — drop 顶层 expandWithDrop 缓存条目
// ============================================================================

describe("makeDropToolCacheEntry — 工具部件 drop 缓存", () => {
  it("input + output 都有 _truncated/_dropped marker", () => {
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

  it("output _summary 含 toolCallId", () => {
    const entry = makeDropToolCacheEntry("tc_abc123", null);
    expect(entry.output._summary).toContain("tc_abc123");
  });
});
