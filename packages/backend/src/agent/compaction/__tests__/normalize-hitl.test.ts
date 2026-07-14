/**
 * HITL 归一化 —— 结构转换(tool part → role=user 文本)+ 两个 HITL 工具自身的渲染逻辑。
 */

import { describe, expect, it } from "vitest";

import type { AskUserQuestionInput } from "@zapvol/common/tools/ask-user-question.tool";
import type { ConfirmInput } from "@zapvol/common/tools/confirm.tool";

import type { ToolNormalizeFn } from "../../tools";
import { askUserQuestionServerConfig } from "../../tools/ask-user-question.tool";
import { confirmServerConfig } from "../../tools/confirm.tool";
import { normalizeHitlParts } from "../normalize-hitl";
import type { PartMessage, UIPart } from "../part-message";

const toolPm = (toolName: string, input: unknown, output: unknown, answered = true): PartMessage => ({
  role: "assistant",
  address: { by: "tool", toolCallId: `tc_${toolName}` },
  tokens: 500,
  part: {
    type: `tool-${toolName}`,
    toolCallId: `tc_${toolName}`,
    state: answered ? "output-available" : "input-available",
    input,
    ...(answered ? { output } : {}),
  } as UIPart,
});

const normalizers: Record<string, ToolNormalizeFn> = { ask_user_question: () => "ANSWERED" };

describe("normalizeHitlParts — structural transform", () => {
  it("answered HITL tool part → role=user text part (short answer → ephemeral, not tool)", () => {
    const out = normalizeHitlParts([toolPm("ask_user_question", { title: "T" }, { f: "v" })], normalizers);
    expect(out).toHaveLength(1);
    expect(out[0].role).toBe("user");
    expect(out[0].address.by).toBe("ephemeral"); // 短答复:deriveAddress → ephemeral(不再是 tool)
    expect((out[0].part as { type: string; text: string }).type).toBe("text");
    expect((out[0].part as { text: string }).text).toBe("ANSWERED");
  });

  it("long answer → content-addressed (goes through deriveAddress like any text part)", () => {
    const long = "decision ".repeat(400); // > ADDRESS_CANDIDATE_MIN_TOKENS
    const out = normalizeHitlParts([toolPm("ask_user_question", { title: "T" }, { f: "v" })], {
      ask_user_question: () => long,
    });
    expect(out[0].address.by).toBe("content"); // 长文本按内容 hash 寻址,可去重 / 可当 summary 锚
  });

  it("unanswered (no output) → tool part left intact (still a live interaction)", () => {
    const pm = toolPm("ask_user_question", { title: "T" }, undefined, false);
    expect(normalizeHitlParts([pm], normalizers)).toEqual([pm]);
  });

  it("non-HITL tool (no normalizer) → unchanged", () => {
    const pm = toolPm("read_file", { path: "x" }, { content: "y" });
    expect(normalizeHitlParts([pm], normalizers)).toEqual([pm]);
  });

  it("empty normalizers map → no-op", () => {
    // Explicit empty map short-circuits. (Omitting the arg defaults to toolRegistry.getNormalizers() —
    // exercised by the compaction integration, not this pure unit which always injects a map.)
    const pm = toolPm("ask_user_question", { title: "T" }, { f: "v" });
    expect(normalizeHitlParts([pm], {})).toEqual([pm]);
  });

  it("undroppable HITL part (shares a signed-reasoning turn) → left as tool part, NOT normalized", () => {
    const pm = { ...toolPm("ask_user_question", { title: "T" }, { f: "v" }), undroppable: true };
    // Normalizing it would orphan the signed reasoning block → provider rejection.
    expect(normalizeHitlParts([pm], normalizers)).toEqual([pm]);
  });
});

describe("ask_user_question.normalize — labels + chosen values", () => {
  it("maps option values back to labels; joins checkbox arrays", () => {
    const input: AskUserQuestionInput = {
      title: "Report options",
      fields: [
        {
          id: "format",
          type: "radio",
          label: "Format",
          required: false,
          options: [{ value: "pdf", label: "PDF document" }],
        },
        {
          id: "sections",
          type: "checkbox",
          label: "Sections",
          required: false,
          options: [
            { value: "sum", label: "Summary" },
            { value: "rec", label: "Recommendations" },
          ],
        },
      ],
    };
    const text = askUserQuestionServerConfig.normalize?.({
      toolName: "ask_user_question",
      input,
      output: { format: "pdf", sections: ["sum", "rec"] },
    });
    expect(text).toContain("Report options");
    expect(text).toContain("Format: PDF document");
    expect(text).toContain("Sections: Summary, Recommendations");
  });

  it("returns null when no field has a value (empty submission / empty checkbox) → not treated as answered", () => {
    const input: AskUserQuestionInput = {
      title: "T",
      fields: [{ id: "picks", type: "checkbox", label: "Picks", required: false, options: [] }],
    };
    // empty-array checkbox = user checked nothing → no value → null (leave tool part intact)
    expect(
      askUserQuestionServerConfig.normalize?.({ toolName: "ask_user_question", input, output: { picks: [] } }),
    ).toBe(null);
    // output present but no matching field id → null
    expect(
      askUserQuestionServerConfig.normalize?.({ toolName: "ask_user_question", input, output: { stale: "x" } }),
    ).toBe(null);
  });
});

describe("confirm.normalize — approval decision", () => {
  const input: ConfirmInput = { message: "Delete production DB" };
  it("renders approved", () => {
    expect(confirmServerConfig.normalize?.({ toolName: "confirm", input, output: { confirmed: true } })).toContain(
      "approved",
    );
  });
  it("renders declined", () => {
    expect(confirmServerConfig.normalize?.({ toolName: "confirm", input, output: { confirmed: false } })).toContain(
      "declined",
    );
  });
});
