/**
 * Tier 3 heuristic extraction unit tests.
 *
 * Hard invariants (from `.claude/design/compaction-decision-log.md` §5.3 + §11.2):
 * 1. Only emits `resource_touched` entries — no fact / constraint / approach_*.
 * 2. All emitted entries have `confidence === "low"`.
 * 3. Same resourceKey within a turn dedups (merges toolCallIds).
 * 4. Unknown tool names are silently skipped.
 * 5. Never throws, never returns null.
 * 6. `fallbackTier === "heuristic"` always.
 */

import { describe, expect, it } from "vitest";

import type { ZapvolUIMessage } from "@zapvol/common";

import type { Turn } from "../../types";
import { extractHeuristic } from "../extract-heuristic";

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

function makeTurn(assistantParts: ReadonlyArray<Record<string, unknown>>): Turn {
  return {
    user: {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "do thing" }],
    } as unknown as Extract<ZapvolUIMessage, { role: "user" }>,
    assistant: {
      id: "a1",
      role: "assistant",
      parts: assistantParts as unknown as Extract<ZapvolUIMessage, { role: "assistant" }>["parts"],
    } as unknown as Extract<ZapvolUIMessage, { role: "assistant" }>,
  };
}

function toolPart(toolName: string, toolCallId: string, input: Record<string, unknown>) {
  return {
    type: `tool-${toolName}`,
    toolCallId,
    state: "output-available",
    input,
    output: { ok: true },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("extractHeuristic", () => {
  it("returns fallbackTier='heuristic' on empty turn", () => {
    const result = extractHeuristic(makeTurn([]));
    expect(result.fallbackTier).toBe("heuristic");
    expect(result.newEntries).toEqual([]);
    expect(result.supersessions).toEqual([]);
  });

  it("emits one resource_touched per read_file call", () => {
    const turn = makeTurn([
      toolPart("read_file", "tc1", { path: "/src/auth.ts" }),
      toolPart("read_file", "tc2", { path: "/src/router.ts" }),
    ]);
    const result = extractHeuristic(turn);

    expect(result.newEntries).toHaveLength(2);
    expect(result.newEntries.every((e) => e.entryType === "resource_touched")).toBe(true);
    expect(result.newEntries.every((e) => e.confidence === "low")).toBe(true);

    const identifiers = result.newEntries.map((e) => (e.content as { identifier: string }).identifier);
    expect(identifiers.sort()).toEqual(["/src/auth.ts", "/src/router.ts"]);
  });

  it("same path within one turn dedups (toolCallIds merge into one entry)", () => {
    const turn = makeTurn([
      toolPart("read_file", "tc1", { path: "/src/auth.ts" }),
      toolPart("read_file", "tc2", { path: "/src/auth.ts" }),
      toolPart("read_file", "tc3", { path: "/src/auth.ts" }),
    ]);
    const result = extractHeuristic(turn);

    expect(result.newEntries).toHaveLength(1);
    const content = result.newEntries[0].content as { toolCallIds: string[]; identifier: string };
    expect(content.identifier).toBe("/src/auth.ts");
    expect(content.toolCallIds.sort()).toEqual(["tc1", "tc2", "tc3"]);
  });

  it("recognises grep and glob with the correct resourceType", () => {
    const turn = makeTurn([
      toolPart("grep", "g1", { pattern: "rateLimit" }),
      toolPart("glob", "gl1", { pattern: "**/*.ts" }),
    ]);
    const result = extractHeuristic(turn);

    expect(result.newEntries).toHaveLength(2);
    const grep = result.newEntries.find((e) => (e.content as { resourceType: string }).resourceType === "grep");
    const glob = result.newEntries.find((e) => (e.content as { resourceType: string }).resourceType === "search");
    expect(grep).toBeDefined();
    expect(glob).toBeDefined();
    expect((grep!.content as { identifier: string }).identifier).toBe("rateLimit");
    expect((glob!.content as { identifier: string }).identifier).toBe("**/*.ts");
  });

  it("unknown tool name is silently skipped (no entries, no throw)", () => {
    const turn = makeTurn([
      toolPart("custom_unknown_tool", "x1", { foo: "bar" }),
      toolPart("execute_query", "x2", { sql: "SELECT 1" }),
    ]);
    const result = extractHeuristic(turn);
    expect(result.newEntries).toEqual([]);
  });

  it("tool part missing input field is skipped (no malformed entry)", () => {
    const turn = makeTurn([
      // read_file without `path` field
      toolPart("read_file", "tc1", { wrong_field: "/x.ts" }),
      // read_file with non-string path
      toolPart("read_file", "tc2", { path: 42 }),
    ]);
    const result = extractHeuristic(turn);
    expect(result.newEntries).toEqual([]);
  });

  it("non-tool parts (text / reasoning) are ignored", () => {
    const turn = makeTurn([
      { type: "text", text: "I'll read auth.ts" } as Record<string, unknown>,
      toolPart("read_file", "tc1", { path: "/src/auth.ts" }),
      { type: "reasoning", text: "thinking..." } as Record<string, unknown>,
    ]);
    const result = extractHeuristic(turn);
    expect(result.newEntries).toHaveLength(1);
    expect((result.newEntries[0].content as { identifier: string }).identifier).toBe("/src/auth.ts");
  });

  it("never produces supersessions (heuristic doesn't have semantic understanding)", () => {
    const turn = makeTurn([
      toolPart("read_file", "tc1", { path: "/x.ts" }),
      toolPart("grep", "tc2", { pattern: "foo" }),
    ]);
    const result = extractHeuristic(turn);
    expect(result.supersessions).toEqual([]);
  });

  it("every emitted entry has assistantId set to the turn's assistantId", () => {
    const turn = makeTurn([toolPart("read_file", "tc1", { path: "/a.ts" })]);
    const result = extractHeuristic(turn);
    expect(result.newEntries[0].assistantId).toBe(turn.assistant.id);
  });
});
