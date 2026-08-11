/**
 * L0 — PartMessage addressing primitives (pure). These guard the invariant everything else
 * rests on: the SAME logical content yields the SAME address regardless of source / whitespace
 * jitter, and short/undroppable parts never get a content address (no collisions on parts we never
 * compact). See DESIGN.md.
 */

import { describe, expect, it } from "vitest";

import {
  ADDRESS_CANDIDATE_MIN_TOKENS,
  addressKey,
  canonicalizeText,
  deriveAddress,
  hashText,
  type UIPart,
} from "../part-message";

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;
const reasoningPart = (text: string): UIPart => ({ type: "reasoning", text }) as UIPart;
const filePart = (): UIPart => ({ type: "file", mediaType: "image/png", url: "data:image/png;base64,AAAA" }) as UIPart;
const toolPart = (toolCallId: string): UIPart =>
  ({
    type: "tool-search",
    toolCallId,
    toolName: "search",
    state: "output-available",
    input: { q: "x" },
    output: { hits: 1 },
  }) as unknown as UIPart;

describe("canonicalizeText", () => {
  it("normalizes CRLF/CR to LF and trims ends", () => {
    expect(canonicalizeText("  a\r\nb\rc  ")).toBe("a\nb\nc");
  });

  it("is idempotent: f(f(x)) === f(x)", () => {
    const samples = ["  hi\r\n", "no change", "\r\n\r\nx\r\n", "  spaced  out  "];
    for (const s of samples) {
      const once = canonicalizeText(s);
      expect(canonicalizeText(once)).toBe(once);
    }
  });
});

describe("hashText", () => {
  it("is deterministic", () => {
    expect(hashText("hello world")).toBe(hashText("hello world"));
  });

  it("is invariant to whitespace jitter (canonicalization)", () => {
    // Same logical text from two sources (one with CRLF + surrounding whitespace) → same hash.
    expect(hashText("line one\nline two")).toBe(hashText("  line one\r\nline two  "));
  });

  it("distinguishes different content", () => {
    expect(hashText("alpha")).not.toBe(hashText("beta"));
  });

  it("returns 16 hex chars", () => {
    expect(hashText("anything at all")).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("deriveAddress", () => {
  it("tool part → tool address keyed by toolCallId (any token size)", () => {
    expect(deriveAddress(toolPart("tc_1"), 5, "0:0")).toEqual({ by: "tool", toolCallId: "tc_1" });
  });

  it("substantial text (≥ MIN tokens) → content address by content hash", () => {
    const p = textPart("a meaningful paragraph worth addressing");
    expect(deriveAddress(p, ADDRESS_CANDIDATE_MIN_TOKENS, "1:0")).toEqual({
      by: "content",
      hash: hashText("a meaningful paragraph worth addressing"),
    });
  });

  it("short text (< MIN tokens) → ephemeral (never a compaction target)", () => {
    expect(deriveAddress(textPart("ok"), ADDRESS_CANDIDATE_MIN_TOKENS - 1, "2:0")).toEqual({
      by: "ephemeral",
      at: "2:0",
    });
  });

  it("reasoning → ephemeral even when large (whole-turn scope, signature coupling)", () => {
    expect(deriveAddress(reasoningPart("long chain of thought ".repeat(50)), 999, "3:0")).toEqual({
      by: "ephemeral",
      at: "3:0",
    });
  });

  it("file → ephemeral", () => {
    expect(deriveAddress(filePart(), 999, "4:1")).toEqual({ by: "ephemeral", at: "4:1" });
  });

  it("same text from two sources → identical address (source-independence)", () => {
    const fromUI = deriveAddress(textPart("the shared body\nof a paragraph"), 400, "5:0");
    const fromModel = deriveAddress(textPart("  the shared body\r\nof a paragraph  "), 400, "9:2");
    expect(fromUI).toEqual(fromModel); // ephemeral index differs, address does not
  });
});

describe("addressKey", () => {
  it("is stable + distinct per addressing scheme", () => {
    expect(addressKey({ by: "tool", toolCallId: "tc_1" })).toBe("t:tc_1");
    expect(addressKey({ by: "content", hash: "abc" })).toBe("c:abc");
    expect(addressKey({ by: "ephemeral", at: "3:0" })).toBe("e:3:0");
  });

  it("keys the same address identically (map stability)", () => {
    const h = deriveAddress(textPart("stable content here"), 400, "0:0");
    expect(addressKey(h)).toBe(addressKey({ ...h }));
  });
});
