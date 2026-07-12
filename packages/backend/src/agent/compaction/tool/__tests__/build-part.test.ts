import { describe, expect, it } from "vitest";

import { buildDroppedToolPart, type ToolPart } from "../build-part";

const toolPart = (): ToolPart =>
  ({
    type: "tool-read",
    toolCallId: "tc_1",
    state: "output-available",
    input: { path: "/x" },
    output: { data: "y".repeat(100) },
  }) as unknown as ToolPart;

describe("buildDroppedToolPart — the drop index card", () => {
  it("keeps call identity + input, replaces output with a recovery note (view_tool_call + read_file + size)", () => {
    const part = buildDroppedToolPart(toolPart(), { offloadPath: "compacted_outputs/t/tc_1.json", rawChars: 18900 });
    // call identity + input preserved (the "what was called" cue — no orphan, still a valid tool pair)
    expect((part as { toolCallId: string }).toolCallId).toBe("tc_1");
    expect((part as { input: unknown }).input).toEqual({ path: "/x" });
    // output collapsed to a recovery note carrying both pointers + the elided size
    const note = (part as { output: { note: string } }).output.note;
    expect(note).toContain('view_tool_call("tc_1")');
    expect(note).toContain('read_file("compacted_outputs/t/tc_1.json")');
    expect(note).toContain("18900");
  });

  it("without an offload path → only the view_tool_call pointer (no read_file)", () => {
    const part = buildDroppedToolPart(toolPart(), { rawChars: 10 });
    const note = (part as { output: { note: string } }).output.note;
    expect(note).toContain('view_tool_call("tc_1")');
    expect(note).not.toContain("read_file");
  });
});
