import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { mergeConsecutiveSameRole } from "../../utils/messages";

// ============================================================================
// 4 场景验证（状态机 §8.7.1.8）
// ============================================================================

describe("mergeConsecutiveSameRole — alternation 修复", () => {
  it("场景 1: Cs text + 后续 text → 合并为单 assistant", () => {
    // Cs 把多个 ToolUIPart 替换为 text，AI SDK 拆出多个 text-only assistant
    const input: ModelMessage[] = [
      { role: "user", content: "请处理任务" },
      { role: "assistant", content: [{ type: "text", text: "已完成阶段 A" }] },
      { role: "assistant", content: [{ type: "text", text: "已完成阶段 B" }] },
      { role: "assistant", content: [{ type: "text", text: "继续工作" }] },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(2); // user + 合并后的 assistant
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("assistant");
    expect(out[1].content).toEqual([
      { type: "text", text: "已完成阶段 A" },
      { type: "text", text: "已完成阶段 B" },
      { type: "text", text: "继续工作" },
    ]);
  });

  it("场景 2: Cs text + 后续 tool_use → 合并 + 后续 tool_result 配对正确", () => {
    const input: ModelMessage[] = [
      { role: "user", content: "查询数据" },
      { role: "assistant", content: [{ type: "text", text: "段摘要" }] },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "tc_Y", toolName: "grep", input: { q: "x" } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_Y", toolName: "grep", output: { type: "text", value: "5 matches" } },
        ],
      },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(3); // user + 合并 assistant + tool
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("assistant");
    expect(Array.isArray(out[1].content)).toBe(true);
    expect((out[1].content as Array<{ type: string }>).length).toBe(2); // text + tool-call
    expect(out[2].role).toBe("tool");
  });

  it("场景 3: 多个连续 text → 全部合并为单 assistant", () => {
    const input: ModelMessage[] = [
      { role: "assistant", content: [{ type: "text", text: "A" }] },
      { role: "assistant", content: [{ type: "text", text: "B" }] },
      { role: "assistant", content: [{ type: "text", text: "C" }] },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(1);
    expect(out[0].content).toEqual([
      { type: "text", text: "A" },
      { type: "text", text: "B" },
      { type: "text", text: "C" },
    ]);
  });

  it("场景 4: turn user 摘要 + 后续 user_R{k+1} → 合并为单 user", () => {
    // turn replace 把 (user_R3, assistant_R3) 替换为 user-role summaryMessage，
    // 紧邻下一 R 的 user_R4 起手
    const input: ModelMessage[] = [
      {
        role: "user",
        content: [{ type: "text", text: "<task_reminder>R_3 summary</task_reminder>" }],
      },
      { role: "user", content: [{ type: "text", text: "用户的下一个问题" }] },
      { role: "assistant", content: [{ type: "text", text: "正在处理" }] },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(2);
    expect(out[0].role).toBe("user");
    expect(out[1].role).toBe("assistant");
    expect((out[0].content as Array<{ type: string; text: string }>).length).toBe(2);
  });
});

// ============================================================================
// 边界 / 不变量
// ============================================================================

describe("mergeConsecutiveSameRole — 边界与不变量", () => {
  it("空数组 → 空数组", () => {
    expect(mergeConsecutiveSameRole([])).toEqual([]);
  });

  it("单条 message → 不变", () => {
    const input: ModelMessage[] = [{ role: "user", content: "hello" }];
    const out = mergeConsecutiveSameRole(input);
    expect(out).toEqual(input);
  });

  it("规整 alternation user/assistant/user → 不动", () => {
    const input: ModelMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: [{ type: "text", text: "A1" }] },
      { role: "user", content: "Q2" },
      { role: "assistant", content: [{ type: "text", text: "A2" }] },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(4);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("连续 tool message 不合并（每条保留独立 toolCallId）", () => {
    const input: ModelMessage[] = [
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_1", toolName: "read_file", output: { type: "text", value: "..." } },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_2", toolName: "grep", output: { type: "text", value: "..." } },
        ],
      },
    ];

    const out = mergeConsecutiveSameRole(input);

    // 不合并：保留 2 条独立 tool message
    expect(out).toHaveLength(2);
    expect(out[0].role).toBe("tool");
    expect(out[1].role).toBe("tool");
  });

  it("string content 与 array content 混合 → 合并时 string 升格为 text block", () => {
    const input: ModelMessage[] = [
      { role: "user", content: "string-form-content" },
      { role: "user", content: [{ type: "text", text: "array-form-content" }] },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(1);
    expect(out[0].content).toEqual([
      { type: "text", text: "string-form-content" },
      { type: "text", text: "array-form-content" },
    ]);
  });

  it("幂等：合法 alternation 输入运行后再运行结果一致", () => {
    const input: ModelMessage[] = [
      { role: "user", content: "Q" },
      { role: "assistant", content: [{ type: "text", text: "A" }] },
      { role: "user", content: "Q2" },
    ];

    const once = mergeConsecutiveSameRole(input);
    const twice = mergeConsecutiveSameRole(once);

    expect(twice).toEqual(once);
  });

  it("幂等：含合并的输入运行两次 → 第二次不再变化", () => {
    const input: ModelMessage[] = [
      { role: "assistant", content: [{ type: "text", text: "A" }] },
      { role: "assistant", content: [{ type: "text", text: "B" }] },
    ];

    const once = mergeConsecutiveSameRole(input);
    const twice = mergeConsecutiveSameRole(once);

    expect(twice).toEqual(once);
    expect(once).toHaveLength(1);
  });

  it("system message 不与下一条 user 合并（不同 role）", () => {
    const input: ModelMessage[] = [
      { role: "system", content: "you are an agent" },
      { role: "user", content: "hi" },
    ];

    const out = mergeConsecutiveSameRole(input);

    expect(out).toHaveLength(2);
    expect(out.map((m) => m.role)).toEqual(["system", "user"]);
  });

  it("连续 system 不合并（mergeable 仅限 user/assistant）", () => {
    const input: ModelMessage[] = [
      { role: "system", content: "rule 1" },
      { role: "system", content: "rule 2" },
    ];

    const out = mergeConsecutiveSameRole(input);

    // system 不在 mergeable 集合内，两条独立保留
    expect(out).toHaveLength(2);
  });
});
