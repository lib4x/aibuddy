/**
 * part-message: reconstruct / toModelMessages round-trip + address stamping.
 *
 * The gate: `toModelMessages(toPartMessages(m))` must preserve m's provider structure
 * (role blocks, tool-call/result pairing, reasoning signature, order). Also checks that reconstruct
 * stamps the right content addresses (tool → toolCallId, substantial text → content hash).
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { toModelMessages, toPartMessages } from "../part-message";

/** Order-preserving structural skeleton of a ModelMessage[] (ignores message ids — none exist). */
function skeleton(messages: ModelMessage[]): string[] {
  const out: string[] = [];
  for (const msg of messages) {
    const content = msg.content;
    if (typeof content === "string") {
      out.push(`${msg.role}:text:${content}`);
      continue;
    }
    for (const part of content as Array<Record<string, unknown>>) {
      switch (part.type) {
        case "text":
          out.push(`${msg.role}:text:${String(part.text)}`);
          break;
        case "reasoning": {
          const po = part.providerOptions as { anthropic?: { signature?: string } } | undefined;
          out.push(`${msg.role}:reasoning:${String(part.text)}:sig=${po?.anthropic?.signature ?? "NONE"}`);
          break;
        }
        case "tool-call":
          out.push(`${msg.role}:call:${String(part.toolCallId)}:${JSON.stringify(part.input)}`);
          break;
        case "tool-result":
          out.push(`${msg.role}:result:${String(part.toolCallId)}`);
          break;
        default:
          out.push(`${msg.role}:${String(part.type)}`);
      }
    }
  }
  return out;
}

async function modelRoundTrip(m: ModelMessage[]): Promise<ModelMessage[]> {
  return toModelMessages(toPartMessages(m));
}

describe("L1 reconstruct/toModelMessages — round-trip preserves provider structure", () => {
  it("plain text turn", async () => {
    const m = [
      { role: "user", content: "hi there" },
      { role: "assistant", content: "hello back" },
    ] as ModelMessage[];
    const sk = skeleton(await modelRoundTrip(m));
    expect(sk).toContain("user:text:hi there");
    expect(sk).toContain("assistant:text:hello back");
  });

  it("tool call + result pairing survives", async () => {
    const m = [
      { role: "user", content: "do it" },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "tc_1", toolName: "search", input: { q: "cats" } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_1", toolName: "search", output: { type: "json", value: { hits: 3 } } },
        ],
      },
    ] as unknown as ModelMessage[];
    const sk = skeleton(await modelRoundTrip(m));
    expect(sk.some((s) => s.includes("call:tc_1") && s.includes("cats"))).toBe(true);
    expect(sk.some((s) => s.startsWith("tool:result:tc_1"))).toBe(true);
  });

  it("reasoning signature survives (via the P0 fix)", async () => {
    const m = [
      { role: "user", content: "compute" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "let me think", providerOptions: { anthropic: { signature: "SIG_XYZ" } } },
          { type: "tool-call", toolCallId: "tc_2", toolName: "calc", input: { n: 2 } },
        ],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_2", toolName: "calc", output: { type: "json", value: 4 } }],
      },
    ] as unknown as ModelMessage[];
    const sk = skeleton(await modelRoundTrip(m));
    expect(sk.some((s) => s.startsWith("assistant:reasoning:let me think") && s.includes("sig=SIG_XYZ"))).toBe(true);
  });

  it("multi-step interleaved tool calls preserve pairing + order", async () => {
    const m = [
      { role: "user", content: "two steps" },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc_a", toolName: "t", input: { s: 1 } }] },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_a", toolName: "t", output: { type: "json", value: "A" } }],
      },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc_b", toolName: "t", input: { s: 2 } }] },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_b", toolName: "t", output: { type: "json", value: "B" } }],
      },
    ] as unknown as ModelMessage[];
    const sk = skeleton(await modelRoundTrip(m));
    const callA = sk.findIndex((s) => s.includes("call:tc_a"));
    const resultA = sk.findIndex((s) => s.startsWith("tool:result:tc_a"));
    const callB = sk.findIndex((s) => s.includes("call:tc_b"));
    const resultB = sk.findIndex((s) => s.startsWith("tool:result:tc_b"));
    expect(callA).toBeGreaterThanOrEqual(0);
    expect(resultA).toBeGreaterThan(callA);
    expect(callB).toBeGreaterThan(resultA);
    expect(resultB).toBeGreaterThan(callB);

    const parts = toPartMessages(m);
    const stepA = parts.find((part) => part.address.by === "tool" && part.address.toolCallId === "tc_a")?.stepIdx;
    const stepB = parts.find((part) => part.address.by === "tool" && part.address.toolCallId === "tc_b")?.stepIdx;
    expect(stepA).toBeDefined();
    expect(stepB).toBeGreaterThan(stepA!);
  });
});

describe("L1 reconstruct — address stamping", () => {
  it("tool parts get tool addresses; substantial text gets a content address", async () => {
    const bigText = "a substantial paragraph ".repeat(80); // > ADDRESS_CANDIDATE_MIN_TOKENS
    const m = [
      { role: "user", content: bigText },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc_9", toolName: "s", input: {} }] },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_9", toolName: "s", output: { type: "json", value: 1 } }],
      },
    ] as unknown as ModelMessage[];
    const parts = toPartMessages(m);
    const schemes = parts.map((p) => p.address.by);
    expect(schemes).toContain("tool");
    expect(schemes).toContain("content");
    const toolPart = parts.find((p) => p.address.by === "tool");
    expect(toolPart?.address).toEqual({ by: "tool", toolCallId: "tc_9" });
  });
});

describe("L1 reconstruct — undroppable stamping (signed-reasoning turns)", () => {
  it("marks a tool part undroppable when its assistant message has a signed reasoning block", () => {
    const m = [
      { role: "user", content: "compute" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "thinking", providerOptions: { anthropic: { signature: "SIG" } } },
          { type: "tool-call", toolCallId: "tc_1", toolName: "calc", input: { n: 2 } },
        ],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_1", toolName: "calc", output: { type: "json", value: 4 } }],
      },
    ] as unknown as ModelMessage[];
    const parts = toPartMessages(m);
    expect(parts.find((p) => p.address.by === "tool")?.undroppable).toBe(true);
  });

  it("does NOT mark undroppable when the assistant message has no signed reasoning", () => {
    const m = [
      { role: "user", content: "compute" },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc_1", toolName: "calc", input: { n: 2 } }] },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_1", toolName: "calc", output: { type: "json", value: 4 } }],
      },
    ] as unknown as ModelMessage[];
    const parts = toPartMessages(m);
    expect(parts.find((p) => p.address.by === "tool")?.undroppable).toBeUndefined();
  });

  it("does not treat unrelated reasoning provider metadata as a signature", () => {
    const messages = [
      { role: "user", content: "compute" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "thinking", providerOptions: { anthropic: { cacheControl: "ephemeral" } } },
          { type: "tool-call", toolCallId: "tc_1", toolName: "calc", input: { n: 2 } },
        ],
      },
    ] as unknown as ModelMessage[];
    const parts = toPartMessages(messages);
    expect(parts.find((part) => part.address.by === "tool")?.undroppable).toBeUndefined();
  });

  it("limits signed-reasoning protection to its model step", () => {
    const messages = [
      { role: "user", content: "compute twice" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "signed", providerOptions: { anthropic: { signature: "SIG" } } },
          { type: "tool-call", toolCallId: "tc_signed", toolName: "calc", input: { n: 1 } },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_signed", toolName: "calc", output: { type: "json", value: 1 } },
        ],
      },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "tc_plain", toolName: "calc", input: { n: 2 } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "tc_plain", toolName: "calc", output: { type: "json", value: 2 } },
        ],
      },
    ] as unknown as ModelMessage[];

    const parts = toPartMessages(messages);
    const signed = parts.find((part) => part.address.by === "tool" && part.address.toolCallId === "tc_signed");
    const plain = parts.find((part) => part.address.by === "tool" && part.address.toolCallId === "tc_plain");
    expect(signed?.undroppable).toBe(true);
    expect(plain?.undroppable).toBeUndefined();
    expect(plain?.stepIdx).toBeGreaterThan(signed?.stepIdx ?? -1);
  });
});
