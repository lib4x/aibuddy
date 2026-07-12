/**
 * toUIMessages — variant coverage for the exhaustive-discrimination fixes.
 *
 * toUIMessages is the reverse of convertToModelMessages. It must handle EVERY member of the
 * SDK's tagged unions (ToolResultOutput ×6, FilePart.data, UserContent parts), or a tool result /
 * file silently vanishes on reconstruction → orphaned tool_use / lost attachment / `new URL("")`.
 * These cases lock in the six-variant tool-output switch, the file-data url recovery, and ImagePart.
 */

import { isToolUIPart, type ModelMessage, type UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { toModelMessages } from "../utils/messages";
import { toUIMessages } from "../utils/model-to-ui";

/** The reconstructed ToolUIPart for a given call id, across all UI messages. */
function toolPart(ui: UIMessage[], toolCallId: string) {
  for (const msg of ui) {
    for (const part of msg.parts) {
      if (isToolUIPart(part) && part.toolCallId === toolCallId) return part;
    }
  }
  return undefined;
}

/** A ModelMessage[] of an assistant tool-call answered by a tool message carrying `output`. */
function callAndResult(output: unknown): ModelMessage[] {
  return [
    { role: "assistant", content: [{ type: "tool-call", toolCallId: "tc1", toolName: "read", input: { p: "x" } }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "tc1", toolName: "read", output }] },
  ] as unknown as ModelMessage[];
}

describe("toUIMessages — tool-result output variants (all 6 pair, none orphan)", () => {
  it("content (multimodal) output → paired as output-available, not dropped", () => {
    const value = [{ type: "text", text: "hi" }];
    const part = toolPart(toUIMessages(callAndResult({ type: "content", value })), "tc1");
    expect(part?.state).toBe("output-available");
    expect((part as { output?: unknown }).output).toEqual(value);
  });

  it("error-json output → paired as output-error (structured error stringified)", () => {
    const part = toolPart(toUIMessages(callAndResult({ type: "error-json", value: { code: "E_BOOM" } })), "tc1");
    expect(part?.state).toBe("output-error");
    expect((part as { errorText?: string }).errorText).toContain("E_BOOM");
  });

  it("json output → output-available", () => {
    const part = toolPart(toUIMessages(callAndResult({ type: "json", value: { ok: true } })), "tc1");
    expect(part?.state).toBe("output-available");
  });

  it("a content result re-projects to a tool-result — the tool_use is NOT orphaned", async () => {
    const back = await toModelMessages(
      toUIMessages(callAndResult({ type: "content", value: [{ type: "text", text: "y" }] })),
    );
    const hasResult = back.some(
      (m) =>
        m.role === "tool" &&
        Array.isArray(m.content) &&
        m.content.some((p) => (p as { toolCallId?: string }).toolCallId === "tc1"),
    );
    expect(hasResult).toBe(true);
  });
});

describe("toUIMessages — file data url recovery (never emits '')", () => {
  const fileMsg = (data: unknown): ModelMessage[] =>
    [{ role: "assistant", content: [{ type: "file", mediaType: "image/png", data }] }] as unknown as ModelMessage[];

  const firstFileUrl = (m: ModelMessage[]): string | undefined => {
    for (const msg of toUIMessages(m)) {
      for (const part of msg.parts) {
        if (part.type === "file") return (part as { url?: string }).url;
      }
    }
    return undefined;
  };

  it("tagged { type:'url', url:URL } → recovers href (not '')", () => {
    expect(firstFileUrl(fileMsg({ type: "url", url: new URL("https://ex.com/y.png") }))).toBe("https://ex.com/y.png");
  });

  it("bare URL → recovers href", () => {
    expect(firstFileUrl(fileMsg(new URL("https://ex.com/z.png")))).toBe("https://ex.com/z.png");
  });

  it("raw bytes → builds a data: URL", () => {
    const url = firstFileUrl(fileMsg(new Uint8Array([1, 2, 3])));
    expect(url?.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("existing data: URL string → passes through unchanged", () => {
    expect(firstFileUrl(fileMsg("data:image/png;base64,AAAA"))).toBe("data:image/png;base64,AAAA");
  });

  it("bare base64 string (SDK DataContent shorthand) → wrapped as data: URL, survives new URL()", async () => {
    // A bare base64 string is bytes, not a URL. Returning it verbatim crashes on re-projection
    // (new URL("iVBOR…") → Invalid URL) — the same failure class the "" fallback caused.
    const url = firstFileUrl(fileMsg("iVBORw0KGgoAAAANSUhEUgAAAAUA"));
    expect(url).toBe("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA");
    expect(() => new URL(url ?? "")).not.toThrow();
    // and the full round-trip through toModelMessages must not throw
    await expect(toModelMessages(toUIMessages(fileMsg("iVBORw0KGgoAAAANSUhEUgAAAAUA")))).resolves.toBeDefined();
  });

  it("provider reference (no string tag) → part dropped gracefully, does not throw or emit ''", () => {
    const ui = toUIMessages(fileMsg({ someProvider: "ref-123" }));
    const fileParts = ui.flatMap((m) => m.parts).filter((p) => p.type === "file");
    expect(fileParts).toHaveLength(0);
  });
});

describe("toUIMessages — user content ImagePart (was silently dropped)", () => {
  it("ImagePart → reconstructed as a file UI part with a url", () => {
    const m = [
      { role: "user", content: [{ type: "image", image: new URL("https://ex.com/i.png"), mediaType: "image/png" }] },
    ] as unknown as ModelMessage[];
    const filePart = toUIMessages(m)[0].parts.find((p) => p.type === "file");
    expect(filePart).toBeDefined();
    expect((filePart as { url?: string }).url).toBe("https://ex.com/i.png");
  });
});
