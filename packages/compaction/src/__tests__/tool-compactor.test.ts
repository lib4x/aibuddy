import { describe, expect, it } from "vitest";

import type { StoredToolCompaction, ToolCompactionRepository } from "../compaction-repository";
import { buildDroppedToolPart, createToolCompactor, type ToolPart } from "../tool-compactor";
import type { CompactionDeps } from "../contracts";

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

describe("createToolCompactor — reduction invariant", () => {
  it("rejects and does not persist a compacted part that is not smaller than the source", async () => {
    const stored: StoredToolCompaction[] = [];
    const repo: ToolCompactionRepository = {
      async put(_taskId, entry) {
        stored.push(entry);
      },
      async find() {
        return null;
      },
    };
    const deps: CompactionDeps = {
      taskId: "task-1",
      storage: { async write() {} },
      compactionModel: {} as never,
      contextWindow: 200_000,
      toolHooks: {
        getCompactors: () => ({
          read: () => ({ kind: "trim", output: { data: "expanded".repeat(1_000) } }),
        }),
        getNormalizers: () => ({}),
      },
    };

    const compactor = createToolCompactor(deps, repo);
    const result = await compactor.compact("tc_1", toolPart());

    expect(result).toBeNull();
    expect(stored).toHaveLength(0);
    expect(await compactor.findCompactedPart("tc_1")).toBeNull();
  });
});
