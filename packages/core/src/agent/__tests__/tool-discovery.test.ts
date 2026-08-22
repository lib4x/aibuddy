import { tool, type ModelMessage, type ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createToolDiscovery, pickDeferredMcpTools, referencedDeferredToolNames } from "@aibuddy/tool";

function mkTools(names: string[]): ToolSet {
  return Object.fromEntries(
    names.map((n) => [n, tool({ description: n, inputSchema: z.object({}), execute: async () => ({}) })]),
  );
}

/** Assistant message with one or more tool-calls. */
function assistantCall(...toolNames: string[]): ModelMessage {
  return {
    role: "assistant",
    content: toolNames.map((toolName, i) => ({ type: "tool-call", toolCallId: `c${i}`, toolName, input: {} })),
  };
}

describe("pickDeferredMcpTools", () => {
  it("defers a bulky server's tools, leaves small servers visible", () => {
    const bigNames = Array.from({ length: 11 }, (_, i) => `big_${i}`); // 11 > per-server 10
    const tools = mkTools([...bigNames, "small_a", "small_b"]);
    const deferred = pickDeferredMcpTools(tools, ["big", "small"]);

    expect(deferred.size).toBe(11);
    for (const n of bigNames) expect(deferred.has(n)).toBe(true);
    expect(deferred.has("small_a")).toBe(false);
  });

  it("defers everything once the aggregate count is exceeded (many small servers)", () => {
    // 31 tools, each its own bucket (no known server names) → no single bucket > 10, but total > 30.
    const names = Array.from({ length: 31 }, (_, i) => `s${i}_do`);
    const deferred = pickDeferredMcpTools(mkTools(names), []);
    expect(deferred.size).toBe(31);
  });

  it("defers nothing for a small, non-bulky loadout", () => {
    const deferred = pickDeferredMcpTools(mkTools(["a_1", "a_2", "b_1"]), ["a", "b"]);
    expect(deferred.size).toBe(0);
  });
});

describe("referencedDeferredToolNames — cross-turn activeTools seed", () => {
  it("keeps a prior-turn tool-call active after a fresh (reset) pool", () => {
    const bigNames = Array.from({ length: 11 }, (_, i) => `big_${i}`);
    const pool = createToolDiscovery(mkTools(bigNames), [], ["big"]);
    if (!pool) throw new Error("expected a discovery pool");

    // Fresh pool (new turn): the deferred tool is NOT yet active — this is exactly the bug window.
    expect(pool.getActiveToolNames()).not.toContain("big_3");

    // Replayed history references big_3 (called in a prior turn).
    const referenced = referencedDeferredToolNames([assistantCall("big_3")], pool);
    expect(referenced).toContain("big_3");

    // Seeding closes the gap: activeTools now ⊇ the history reference.
    pool.discover(referenced);
    expect(pool.getActiveToolNames()).toContain("big_3");
  });

  it("returns only deferred references, ignoring visible/core tool-calls", () => {
    const bigNames = Array.from({ length: 11 }, (_, i) => `big_${i}`);
    const pool = createToolDiscovery(mkTools(bigNames), [], ["big"]);
    if (!pool) throw new Error("expected a discovery pool");

    const referenced = referencedDeferredToolNames([assistantCall("big_0", "some_core_tool")], pool);
    expect(referenced).toContain("big_0");
    expect(referenced).not.toContain("some_core_tool");
  });

  it("returns nothing when history has no deferred tool-calls", () => {
    const bigNames = Array.from({ length: 11 }, (_, i) => `big_${i}`);
    const pool = createToolDiscovery(mkTools(bigNames), [], ["big"]);
    if (!pool) throw new Error("expected a discovery pool");

    expect(referencedDeferredToolNames([{ role: "user", content: "hi" }], pool)).toEqual([]);
  });
});
