/**
 * L3 — pure levers: dropToPointer (recovery-pointer placeholders) + restore (Phase-1 projection:
 * summary collapse + per-part swap). Both pure over their inputs.
 */

import { describe, expect, it } from "vitest";

import { dropToPointer, restore, stripHistoricalMedia } from "../levers";
import { addressKey, type PartAddress, type PartMessage, type UIPart } from "../part-message";
import { createSnapshotStore, summaryKey, type PartSnapshot, type SummarySnapshot } from "../snapshot-store";

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;

const pm = (address: PartAddress, opts: Partial<PartMessage> = {}): PartMessage => ({
  address,
  role: "assistant",
  turnId: opts.turnId ?? null,
  tokens: opts.tokens ?? 500,
  part: opts.part ?? textPart("raw content"),
});

describe("dropToPointer", () => {
  it("tool part → placeholder recovers via view_tool_call, method 'drop'", () => {
    const r = dropToPointer(pm({ by: "tool", toolCallId: "tc_1" }));
    expect((r.part as { text: string }).text).toContain('view_tool_call("tc_1")');
    expect(r.snapshot).toMatchObject({ kind: "part", method: "drop", rawTokens: 500 });
  });

  it("content part with turnId → placeholder recovers via view_turn", () => {
    const r = dropToPointer(pm({ by: "content", hash: "abc" }, { turnId: "a7" }));
    expect((r.part as { text: string }).text).toContain('view_turn("a7")');
  });

  it("in-flight (no turnId, non-tool) → notes not-yet-recoverable", () => {
    const r = dropToPointer(pm({ by: "content", hash: "abc" }, { turnId: null }));
    expect((r.part as { text: string }).text).toContain("not yet recoverable");
  });

  it("reduced part is much smaller than the raw", () => {
    const r = dropToPointer(pm({ by: "tool", toolCallId: "tc_1" }, { tokens: 5000 }));
    const snap = r.snapshot as PartSnapshot;
    expect(snap.reducedTokens).toBeLessThan(snap.rawTokens);
  });
});

describe("stripHistoricalMedia", () => {
  const imagePart = (): UIPart =>
    ({ type: "file", mediaType: "image/png", url: "data:image/png;base64,AAAA" }) as UIPart;
  const mediaPm = (opts: Partial<PartMessage>): PartMessage => ({
    address: { by: "position", at: "0:0" },
    role: opts.role ?? "user",
    turnId: opts.turnId ?? null,
    tokens: opts.tokens ?? 2000,
    part: opts.part ?? imagePart(),
    ...(opts.coupled ? { coupled: true } : {}),
  });

  it("replaces a historical image (turnId set) with a small text placeholder", () => {
    const out = stripHistoricalMedia([mediaPm({ turnId: "a1", tokens: 2000 })]);
    expect((out[0].part as { type: string }).type).toBe("text");
    expect((out[0].part as { text: string }).text).toContain("earlier media omitted");
    expect(out[0].tokens).toBeLessThan(2000);
  });

  it("strips a historical NON-image inline file too (audio/video/pdf as a data-url, no path)", () => {
    const audio = mediaPm({
      turnId: "a1",
      part: { type: "file", mediaType: "audio/mpeg", url: "data:audio/mpeg;base64,AAAA" } as UIPart,
    });
    const out = stripHistoricalMedia([audio]);
    expect((out[0].part as { type: string }).type).toBe("text"); // inline binary → stripped
    expect((out[0].part as { text: string }).text).toContain("earlier media omitted");
  });

  it("keeps the in-flight turn's image (turnId null) — the agent still needs to see it", () => {
    const parts = [mediaPm({ turnId: null })];
    expect(stripHistoricalMedia(parts)).toEqual(parts); // untouched
  });

  it("does not strip a coupled (signed-reasoning) media part", () => {
    const parts = [mediaPm({ turnId: "a1", coupled: true })];
    expect(stripHistoricalMedia(parts)).toEqual(parts);
  });

  it("leaves plain text and PATH-file references untouched (path is a re-readable handle)", () => {
    const text = pm({ by: "content", hash: "h" }, { turnId: "a1", part: textPart("hello") });
    const pathFile = mediaPm({
      turnId: "a1",
      part: { type: "file", filename: "doc.pdf", path: "uploads/doc.pdf" } as unknown as UIPart,
    });
    const out = stripHistoricalMedia([text, pathFile]);
    expect(out[0]).toEqual(text);
    expect((out[1].part as { type: string }).type).toBe("file"); // path-file kept (small + useful path)
  });
});

describe("restore — per-part swap", () => {
  it("swaps in a stored reduced form by addressKey; leaves un-stored parts untouched", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const toolAddr: PartAddress = { by: "tool", toolCallId: "tc_1" };
    await store.put(addressKey(toolAddr), {
      kind: "part",
      method: "llm",
      part: textPart("COMPACTED"),
      rawTokens: 1000,
      reducedTokens: 20,
    });

    const parts = [
      pm(toolAddr, { part: textPart("raw tool output") }),
      pm({ by: "content", hash: "h9" }, { part: textPart("kept raw") }),
    ];
    const out = restore(parts, store);

    expect((out[0].part as { text: string }).text).toBe("COMPACTED");
    expect(out[0].tokens).toBe(20);
    expect((out[1].part as { text: string }).text).toBe("kept raw"); // un-stored → unchanged
  });

  it("identity when store is empty", () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm({ by: "tool", toolCallId: "tc_1" }), pm({ by: "content", hash: "h1" })];
    expect(restore(parts, store)).toEqual(parts);
  });
});

describe("restore — advancing-summary collapse", () => {
  it("replaces the covered prefix (through coverage boundary) with one summary part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const boundary: PartAddress = { by: "tool", toolCallId: "tc_2" };
    const summary: SummarySnapshot = {
      kind: "summary",
      content: "SUMMARY of turns 1-2",
      coverage: addressKey(boundary), // through tc_2
      prevKey: null,
      seq: 0,
      reducedTokens: 40,
    };
    await store.put(summaryKey(addressKey(boundary)), summary);

    const parts = [
      pm({ by: "tool", toolCallId: "tc_1" }, { part: textPart("old 1") }),
      pm(boundary, { part: textPart("old 2 (boundary)") }),
      pm({ by: "content", hash: "h_new" }, { part: textPart("recent, kept") }),
    ];
    const out = restore(parts, store);

    expect(out).toHaveLength(2); // [summary, recent]
    expect((out[0].part as { text: string }).text).toContain("SUMMARY of turns 1-2");
    expect((out[0].part as { text: string }).text).toContain("## Task Context"); // v1-parity framing header
    expect(out[0].role).toBe("user");
    expect((out[1].part as { text: string }).text).toBe("recent, kept");
  });

  it("skips collapse defensively when the coverage boundary is absent", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(summaryKey("t:missing"), {
      kind: "summary",
      content: "S",
      coverage: "t:missing",
      prevKey: null,
      seq: 0,
      reducedTokens: 10,
    });
    const parts = [pm({ by: "tool", toolCallId: "tc_1" })];
    expect(restore(parts, store)).toHaveLength(1); // unchanged, no crash
  });
});
