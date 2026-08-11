import { simulateReadableStream, stepCountIs, ToolLoopAgent } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";

import type { ISandbox } from "../../../infra/sandbox";
import { runtimeContextSchema } from "../../context";
import { filesystemServerConfig } from "../filesystem.tool";

/**
 * Regression guard for the `toolsContext` wiring.
 *
 * ai@7 delivers a tool `execute`'s `options.context` from `toolsContext[toolName]`,
 * NOT from `runtimeContext`. `runAgentLoop` must map every tool name → the shared
 * RuntimeContext via `toolsContext`; if that wiring regresses, every context-reading
 * tool gets `context: undefined` and the first `context.sandbox` access throws
 * "Cannot read properties of undefined (reading 'sandbox')" (surfaced originally as
 * "沙箱不可用"). This test pins the contract end-to-end: mock model → ToolLoopAgent
 * → write_file.execute must reach `context.sandbox`.
 */

// ai@7's LanguageModelV3Usage restructured token counts into per-cache / per-kind
// objects (and dropped the flat totalTokens) — the mock's finish chunk must match.
// The provider-level stream-part type, derived from the mock itself (its `doStream`
// is `LanguageModelV3['doStream']`). Deriving keeps this in lockstep with whatever
// @ai-sdk/provider version `ai` resolves — no direct dep, no version pin to drift.
// Passed as simulateReadableStream's generic so the produced ReadableStream matches
// exactly (ReadableStream<T> is invariant, so inferred literal unions won't assign).
type StreamPart =
  Awaited<ReturnType<MockLanguageModelV3["doStream"]>> extends { stream: ReadableStream<infer P> } ? P : never;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

function mockWriteFileModel() {
  return new MockLanguageModelV3({
    doStream: [
      {
        stream: simulateReadableStream<StreamPart>({
          chunks: [
            { type: "stream-start", warnings: [] },
            {
              type: "tool-call",
              toolCallId: "tc1",
              toolName: "write_file",
              input: JSON.stringify({ path: "proof.txt", content: "hi" }),
            },
            { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
          ],
        }),
      },
      {
        stream: simulateReadableStream<StreamPart>({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "done" },
            { type: "text-end", id: "t1" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ],
        }),
      },
    ],
  });
}

describe("toolsContext wiring", () => {
  it("delivers the RuntimeContext to a tool's execute (write_file reaches context.sandbox)", async () => {
    const writeCalls: Array<{ path: string; content: string }> = [];
    // Stub sandbox — records write_file's delegation. If `context` were undefined,
    // `context.sandbox` throws before this is ever called.
    const sandbox = {
      type: "node",
      id: "test",
      name: "test",
      workspace: "/w",
      summary: { runtime: "test", platform: "test" },
      writeFile: async (o: { path: string; content: string }) => {
        writeCalls.push({ path: o.path, content: o.content });
        return { path: o.path, bytesWritten: o.content.length, created: true };
      },
    } as unknown as ISandbox;

    const context = runtimeContextSchema.parse({ taskId: "t", userId: "u", sandbox });
    const tools = await filesystemServerConfig.createTools({ sandbox });

    const agent = new ToolLoopAgent({
      model: mockWriteFileModel(),
      tools,
      stopWhen: stepCountIs(3),
      runtimeContext: context,
      // Mirrors runAgentLoop: every tool name → the shared context. `as never` bridges
      // the ToolSet context-erasure (see agent-loop.ts); the value is a valid ToolContext.
      toolsContext: Object.fromEntries(Object.keys(tools).map((n) => [n, context])) as never,
    });

    let streamError = "";
    const result = await agent.stream({ messages: [{ role: "user", content: "write it" }] });
    for await (const part of result.fullStream) {
      if (part.type === "error") streamError = String((part as { error?: unknown }).error);
    }
    // ai@7's result.text is a PromiseLike (no .catch) — await inside try/catch.
    try {
      await result.text;
    } catch (e) {
      streamError = String(e);
    }

    expect(streamError).toBe("");
    expect(writeCalls).toEqual([{ path: "proof.txt", content: "hi" }]);
  });
});
