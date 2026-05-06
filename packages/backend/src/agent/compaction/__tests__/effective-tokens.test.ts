import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { TOOL_TARGET_TOKENS } from "../config";
import { countEffectiveRoundTokens } from "../tiers/round";
import { countEffectiveSegmentTokens } from "../tiers/segment";
import type { RoundView, StageGroup } from "../types";
import { estimateTokens } from "../utils/messages";

// 构造一个 StageGroup（部分字段不影响测试，用最小 stub）
function makeStage(parts: StageGroup["parts"]): StageGroup {
  return {
    displayTodo: { id: "td_1", content: "test stage", status: "done" },
    anchorToolCallId: "anchor",
    parts,
    startPartIndex: 0,
    completed: true,
    todos: [],
  };
}

function toolPart(toolCallId: string, dataSize = 100): StageGroup["parts"][number] {
  return {
    type: "tool-test_tool",
    toolCallId,
    state: "output-available",
    input: { x: "a".repeat(dataSize) },
    output: "y".repeat(dataSize),
  } as unknown as StageGroup["parts"][number];
}

function textPart(text: string): StageGroup["parts"][number] {
  return { type: "text", text } as StageGroup["parts"][number];
}

describe("countEffectiveSegmentTokens — Cs 段 effective tokens 估算", () => {
  it("空 Ct + 全 raw parts → 等价于 estimateTokens 直接累加", () => {
    const parts = [textPart("opening"), toolPart("tc_1"), toolPart("tc_2")];
    const stage = makeStage(parts);
    const ct = new Set<string>();

    const eff = countEffectiveSegmentTokens(stage, ct);
    const raw = parts.reduce((sum, p) => sum + estimateTokens(p), 0);

    expect(eff).toBe(raw);
  });

  it("Ct 中的 part 计 TOOL_TARGET_TOKENS，不在 Ct 中的计 raw", () => {
    const parts = [toolPart("tc_1", 200), toolPart("tc_2", 200)];
    const stage = makeStage(parts);
    const ct = new Set(["tc_1"]); // tc_1 已在 Ct，tc_2 未压

    const eff = countEffectiveSegmentTokens(stage, ct);
    const raw_tc2 = estimateTokens(parts[1]);

    expect(eff).toBe(TOOL_TARGET_TOKENS + raw_tc2);
  });

  it("全部 part 都在 Ct → effective = parts.length × TOOL_TARGET_TOKENS", () => {
    const parts = [toolPart("tc_a"), toolPart("tc_b"), toolPart("tc_c")];
    const stage = makeStage(parts);
    const ct = new Set(["tc_a", "tc_b", "tc_c"]);

    const eff = countEffectiveSegmentTokens(stage, ct);

    expect(eff).toBe(3 * TOOL_TARGET_TOKENS);
  });

  it("非 tool part（text）不受 Ct 影响", () => {
    const parts = [textPart("intro thought"), toolPart("tc_1"), textPart("conclusion")];
    const stage = makeStage(parts);
    const ct = new Set(["tc_1"]);

    const eff = countEffectiveSegmentTokens(stage, ct);
    const expected = estimateTokens(parts[0]) + TOOL_TARGET_TOKENS + estimateTokens(parts[2]);

    expect(eff).toBe(expected);
  });

  it("空 parts → 0", () => {
    const stage = makeStage([]);
    expect(countEffectiveSegmentTokens(stage, new Set())).toBe(0);
  });

  it("raw 高估的代表场景：大 tool 已被 Ct 压成 TOOL_TARGET_TOKENS", () => {
    // 现实：大工具被 Ct 压成 TOOL_TARGET_TOKENS=1500
    // raw 估算会高估，effective 估算应反映 TOOL_TARGET_TOKENS
    const parts = [toolPart("tc_compact", 500)]; // 500 chars input + output 各
    const stage = makeStage(parts);
    const ctEmpty = new Set<string>();
    const ctCompact = new Set(["tc_compact"]);

    const rawEstimate = countEffectiveSegmentTokens(stage, ctEmpty);
    const effEstimate = countEffectiveSegmentTokens(stage, ctCompact);

    // raw 完全可能 < TOOL_TARGET_TOKENS（小工具）—— effective 强制 TOOL_TARGET_TOKENS 实际是 over-charge
    // 但用例旨在验证 ct membership 切换 raw/TOOL_TARGET_TOKENS 的逻辑
    expect(rawEstimate).not.toBe(effEstimate);
    expect(effEstimate).toBe(TOOL_TARGET_TOKENS);
  });
});

// ============================================================================
// countEffectiveRoundTokens — Cr 候选估算
// ============================================================================

function makeRound(userText: string, assistantParts: UIMessage["parts"] | null): RoundView {
  const userMsg: UIMessage = {
    id: "u",
    role: "user",
    parts: [{ type: "text", text: userText }],
  } as UIMessage;
  const assistantMsg: UIMessage | null = assistantParts
    ? ({ id: "a", role: "assistant", parts: assistantParts } as UIMessage)
    : null;
  return {
    index: 0,
    userMsg,
    assistantMsg,
    totalTokens: 0,
  };
}

describe("countEffectiveRoundTokens — Cr 候选估算", () => {
  it("仅 user（assistantMsg=null）→ 只算 user", () => {
    const round = makeRound("hello", null);
    const eff = countEffectiveRoundTokens(round, new Set());
    expect(eff).toBeGreaterThan(0);
  });

  it("user + assistant text part（无 tool）→ 累加 raw", () => {
    const round = makeRound("q", [{ type: "text", text: "answer" }] as UIMessage["parts"]);
    const eff = countEffectiveRoundTokens(round, new Set());
    expect(eff).toBeGreaterThan(0);
  });

  it("assistant 含 Ct part → 该 part 计 TOOL_TARGET_TOKENS", () => {
    const parts = [
      { type: "text", text: "thinking" },
      toolPart("tc_compacted", 200),
      toolPart("tc_raw", 200),
    ] as UIMessage["parts"];
    const round = makeRound("q", parts);

    const ctEmpty = new Set<string>();
    const ctCompact = new Set(["tc_compacted"]);

    const effRaw = countEffectiveRoundTokens(round, ctEmpty);
    const effCompact = countEffectiveRoundTokens(round, ctCompact);

    // 应用 Ct 后 effective 应不同（TOOL_TARGET_TOKENS 替代 raw count）
    expect(effRaw).not.toBe(effCompact);
  });
});
