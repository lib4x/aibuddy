/**
 * GATE TEST for the PartMessage[] / X design.
 *
 * X hinges on ONE unproven invariant: the reconstruct → re-project round-trip must be
 * lossless for the part kinds X newly touches (text, reasoning, file, user), not just for
 * tool parts (which survive via toolCallId, already relied on today).
 *
 * The current in-loop compaction ONLY compacts tool parts, so any pre-existing lossiness on
 * text/reasoning/file is DORMANT — never exercised, never noticed. The moment X addresses and
 * drops those parts, dormant lossiness becomes a live bug (esp. Anthropic reasoning signatures
 * dropped → provider rejects a tool-use turn).
 *
 * This test probes the round-trip that already exists today:
 *
 *     m  ──toUIMessages──▶  UIMessage[]  ──toModelMessages(SDK)──▶  m'
 *
 * and asserts m' preserves m's provider-relevant structure PER PART KIND. A failing case
 * pinpoints exactly which kind reconstruct loses, which is the go/no-go signal for X.
 *
 * (Uses toUIMessages directly — the fn slated to become reconstructPartMessages. The regroup
 * step doesn't exist yet; toModelMessages is the SDK projection that both today's flow and X's
 * final `regroup → convertToModelMessages` bottom out in.)
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { toModelMessages } from "../utils/messages";
import { toUIMessages } from "../utils/model-to-ui";

async function roundTrip(m: ModelMessage[]): Promise<ModelMessage[]> {
  return toModelMessages(toUIMessages(m));
}

/** Flatten a ModelMessage[] into a comparable structural skeleton (order-preserving). */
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
          out.push(`${msg.role}:reasoning:${String(part.text)}:sig=${po?.anthropic?.signature ?? "MISSING"}`);
          break;
        }
        case "tool-call":
          out.push(`${msg.role}:call:${String(part.toolCallId)}:${JSON.stringify(part.input)}`);
          break;
        case "tool-result":
          out.push(`${msg.role}:result:${String(part.toolCallId)}:${JSON.stringify(part.output)}`);
          break;
        case "file": {
          // SDK normalizes `data` to `{ type: "url", url }` on the way back — unwrap it.
          const data = part.data as string | { url?: string } | undefined;
          const dataStr = typeof data === "string" ? data : (data?.url ?? "");
          out.push(`${msg.role}:file:${String(part.mediaType)}:${dataStr}`);
          break;
        }
        default:
          out.push(`${msg.role}:${String(part.type)}`);
      }
    }
  }
  return out;
}

describe("reconstruct → re-project round-trip fidelity (X gate)", () => {
  it("plain text turn survives", async () => {
    const m = [
      { role: "user", content: "hi there" },
      { role: "assistant", content: "hello back" },
    ] as ModelMessage[];
    const rt = await roundTrip(m);
    expect(skeleton(rt)).toContain("user:text:hi there");
    expect(skeleton(rt)).toContain("assistant:text:hello back");
  });

  it("tool call + result pair survives (toolCallId, input, output)", async () => {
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
    const rt = await roundTrip(m);
    const sk = skeleton(rt);
    expect(sk.some((s) => s.includes("call:tc_1") && s.includes("cats"))).toBe(true);
    expect(sk.some((s) => s.startsWith("tool:result:tc_1"))).toBe(true);
  });

  it("assistant reasoning text survives", async () => {
    const m = [
      { role: "user", content: "why?" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "because of X" },
          { type: "text", text: "the answer" },
        ],
      },
    ] as unknown as ModelMessage[];
    const rt = await roundTrip(m);
    const sk = skeleton(rt);
    expect(sk.some((s) => s.startsWith("assistant:reasoning:because of X"))).toBe(true);
  });

  // FIXED (was the known-failing gate): reconstruct now carries reasoning `providerOptions` →
  // `providerMetadata`, so the Anthropic thinking signature survives the round-trip. This also
  // fixed a latent bug in the live step-compactor path (it round-trips the whole prefix through
  // toUIMessages whenever it fires). Guards against regression.
  it("CRITICAL: Anthropic reasoning signature survives (needed for tool-use turns)", async () => {
    const m = [
      { role: "user", content: "compute" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "let me think", providerOptions: { anthropic: { signature: "SIG_ABC123" } } },
          { type: "tool-call", toolCallId: "tc_2", toolName: "calc", input: { n: 2 } },
        ],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "tc_2", toolName: "calc", output: { type: "json", value: 4 } }],
      },
    ] as unknown as ModelMessage[];
    const rt = await roundTrip(m);
    const sk = skeleton(rt);
    const reasoning = sk.find((s) => s.startsWith("assistant:reasoning:let me think"));
    expect(reasoning).toBeDefined();
    expect(reasoning).toContain("sig=SIG_ABC123");
  });

  it("multi-step assistant (interleaved tool calls) preserves pairing + order", async () => {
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
    const rt = await roundTrip(m);
    const sk = skeleton(rt);
    const callA = sk.findIndex((s) => s.includes("call:tc_a"));
    const resultA = sk.findIndex((s) => s.startsWith("tool:result:tc_a"));
    const callB = sk.findIndex((s) => s.includes("call:tc_b"));
    const resultB = sk.findIndex((s) => s.startsWith("tool:result:tc_b"));
    expect(callA).toBeGreaterThanOrEqual(0);
    expect(resultA).toBeGreaterThan(callA);
    expect(callB).toBeGreaterThan(resultA);
    expect(resultB).toBeGreaterThan(callB);
  });

  it("user file part survives (mediaType + data)", async () => {
    const m = [
      {
        role: "user",
        content: [
          { type: "text", text: "look at this" },
          { type: "file", mediaType: "image/png", data: "data:image/png;base64,AAAA" },
        ],
      },
    ] as unknown as ModelMessage[];
    const rt = await roundTrip(m);
    const sk = skeleton(rt);
    expect(sk.some((s) => s.startsWith("user:file:image/png") && s.includes("AAAA"))).toBe(true);
  });
});
