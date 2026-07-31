import { describe, expect, it } from "vitest";

import { buildDroppedToolPart, type ToolPart } from "../tool-compactor";

const toolPart = (): ToolPart =>
  ({
    type: "tool-read",
    toolCallId: "tc_1",
    state: "output-available",
    input: { path: "/x" },
    output: { data: "y".repeat(100) },
  }) as unknown as ToolPart;

describe("buildDroppedToolPart — the drop purge shell", () => {
  it("keeps call identity but elides input + output; no recovery pointer (true purge)", () => {
    const part = buildDroppedToolPart(toolPart());
    // call identity preserved → valid tool pair, no orphan / no signature break
    expect((part as { toolCallId: string }).toolCallId).toBe("tc_1");
    // both input and output content discarded — nothing retained, nothing recoverable
    expect((part as { input: unknown }).input).toEqual({});
    const note = (part as { output: { note: string } }).output.note;
    expect(note).not.toContain("view_tool_call");
    expect(note).not.toContain("read_file");
    expect(note).toContain("discarded");
  });

  it("no-output part (input-only): elides input, adds no output shell", () => {
    const inputOnly = { ...toolPart(), state: "input-available", output: undefined } as unknown as ToolPart;
    const part = buildDroppedToolPart(inputOnly);
    expect((part as { toolCallId: string }).toolCallId).toBe("tc_1");
    expect((part as { input: unknown }).input).toEqual({});
    expect((part as { output?: unknown }).output).toBeUndefined(); // no fabricated output on a call with none
  });
});
