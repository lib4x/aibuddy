import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { countCurrentStepInputTokens, countNextStepInputTokens } from "../input-tokens";
import { estimateTokens } from "../utils/messages";

function userMsg(text = "q"): ModelMessage {
  return { role: "user", content: text };
}

function assistantMsg(text = "a"): ModelMessage {
  return { role: "assistant", content: [{ type: "text", text }] };
}

function toolMsg(callId: string, output = "result"): ModelMessage {
  return {
    role: "tool",
    content: [
      { type: "tool-result", toolCallId: callId, toolName: "test_tool", output: { type: "text", value: output } },
    ],
  };
}

describe("countPendingInputTokens — 统计 tail 未送 LLM 消息", () => {
  it("空数组 → 0", () => {
    expect(countNextStepInputTokens([])).toBe(0);
  });

  it("末尾是 assistant（无新 tail）→ 0", () => {
    const msgs = [userMsg("q"), assistantMsg("a")];
    expect(countNextStepInputTokens(msgs)).toBe(0);
  });

  it("末尾 1 个 tool（轮内常规：LLM 返回 tool_use 后执行）→ 计 tool tokens", () => {
    const msgs = [userMsg("q"), assistantMsg("a"), toolMsg("tc_1")];
    expect(countNextStepInputTokens(msgs)).toBeGreaterThan(0);
    expect(countNextStepInputTokens(msgs)).toBe(estimateTokens(msgs[2]));
  });

  it("末尾多个 tool（多 tool_use 并发）→ 累加所有", () => {
    const msgs = [userMsg("q"), assistantMsg("a"), toolMsg("tc_1"), toolMsg("tc_2"), toolMsg("tc_3")];
    const expected = estimateTokens(msgs[2]) + estimateTokens(msgs[3]) + estimateTokens(msgs[4]);
    expect(countNextStepInputTokens(msgs)).toBe(expected);
  });

  it("末尾 user（R_{n+1}.S_1 起手，前一条 assistant）→ 计 user tokens", () => {
    const msgs = [userMsg("q1"), assistantMsg("a1"), userMsg("q2")];
    expect(countNextStepInputTokens(msgs)).toBe(estimateTokens(msgs[2]));
  });

  it("末尾 user，前面有 tool 串（R_n 中断 R_{n+1} 接管）→ 计 user + tool 串", () => {
    const msgs = [
      userMsg("q1"),
      assistantMsg("a1"),
      toolMsg("tc_1"), // tool 1
      toolMsg("tc_2"), // tool 2
      userMsg("q2"), // 中断
    ];
    const expected = estimateTokens(msgs[2]) + estimateTokens(msgs[3]) + estimateTokens(msgs[4]);
    expect(countNextStepInputTokens(msgs)).toBe(expected);
  });

  it("最后一条 assistant 后无内容 → 0", () => {
    const msgs = [userMsg("q"), assistantMsg("a"), userMsg("q2"), assistantMsg("a2")];
    expect(countNextStepInputTokens(msgs)).toBe(0);
  });
});

describe("countCurrentStepInput — 状态机 §5 token 估算", () => {
  it("S_1（首步无 prevStepTotalTokens）→ 全量 estimateTokens", () => {
    const msgs = [userMsg("hello")];
    const result = countCurrentStepInputTokens(msgs, null);
    expect(result).toBe(estimateTokens(msgs));
  });

  it("非首步：prevStepTotalTokens + tail 增量", () => {
    const msgs = [userMsg("q"), assistantMsg("a"), toolMsg("tc_1")];
    const prevStepTotalTokens = 1000;
    const tail = estimateTokens(msgs[2]);
    expect(countCurrentStepInputTokens(msgs, prevStepTotalTokens)).toBe(prevStepTotalTokens + tail);
  });

  it("空 rawMsgs + 非空 prevStepTotalTokens → 等于 prevStepTotalTokens（无新 tail）", () => {
    const result = countCurrentStepInputTokens([], 5000);
    expect(result).toBe(5000);
  });

  it("仅 assistant 末尾 → 等于 prevStepTotalTokens（无 tail 增量）", () => {
    const msgs = [userMsg("q"), assistantMsg("a")];
    const result = countCurrentStepInputTokens(msgs, 1000);
    expect(result).toBe(1000);
  });

  it("S_1 边界保守：单 user 消息算全量", () => {
    const msgs = [userMsg("user task")];
    const prevStepTotalTokens = null;
    const result = countCurrentStepInputTokens(msgs, prevStepTotalTokens);
    expect(result).toBeGreaterThan(0);
    expect(result).toBe(estimateTokens(msgs));
  });
});
