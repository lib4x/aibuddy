/**
 * Unit tests for `toolOffloadPath` —— the shared offload path convention (write side = tool-compactor,
 * read side = view_tool_call). The point of the pure function is that both sides derive the SAME path.
 */
import { describe, expect, it } from "vitest";

import { OFFLOAD_DIR_TOOL, toolOffloadPath } from "../tool-offload-path";

describe("toolOffloadPath", () => {
  it("shapes the path as `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`", () => {
    expect(toolOffloadPath("t-abc", "tc_123")).toBe(`${OFFLOAD_DIR_TOOL}/t-abc/tc_123.json`);
  });

  it("namespaces by taskId so different tasks never collide on the same toolCallId", () => {
    expect(toolOffloadPath("task-a", "tc_1")).not.toBe(toolOffloadPath("task-b", "tc_1"));
  });
});
