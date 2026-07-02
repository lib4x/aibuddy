/**
 * Transcript serialization + summary-block extraction — shared compaction utils.
 *
 * Relocated from the (removed) v2 engine; used by the rolling summarization to (a) render
 * a turn into a plain-text transcript for the summary LLM, and (b) pull the
 * `<summary>` block out of the model's `<analysis>`/`<summary>` response.
 */

import { isToolUIPart } from "ai";

import type { ZapvolMessagePart, ZapvolUIMessage } from "@zapvol/common";

import { stringifyValue } from "./text";

// Tool I/O caps for the summarization transcript. The summarize needs the gist of a tool
// call (what ran + the essential result), not its full bytes — and the raw
// stays recoverable via view_turn. Capping the bulky tool phase here bounds the
// summarize INPUT (the other half of the Σ-cap, alongside the prev-summary budget),
// so a turn with huge tool outputs can't blow the compaction model's window.
const MAX_TOOL_OUTPUT_CHARS = 4000;
const MAX_TOOL_INPUT_CHARS = 2000;

/** Head-truncate `s` to `max` chars with a recovery marker. Shared by the summarize transcript
 *  rendering and v3's per-part summarizer input. */
export function cap(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max)}…[truncated ${s.length - max} chars; view_turn to recover]`;
}

/**
 * Pull out the `<summary>` block, discarding the `<analysis>` scratchpad.
 *
 * Graceful degradation: with no `<summary>` tag, strip any `<analysis>` block and
 * return the rest (so we still get the model's text rather than empty).
 */
export function extractSummaryBlock(text: string): string {
  const match = text.match(/<summary>([\s\S]*?)<\/summary>/i);
  if (match) return match[1].trim();
  const stripped = text.replace(/<analysis>[\s\S]*?<\/analysis>/gi, "").trim();
  return stripped.length > 0 ? stripped : text.trim();
}

/**
 * Serialize messages into a plain-text transcript for the summary call.
 * Text parts render as-is; tool parts render as `[tool NAME] input → output`
 * (micro-compacted outputs show their placeholder — the summarizer should not
 * re-expand cleared bulk). reasoning / data / file / step parts are dropped as
 * process noise.
 */
export function formatTranscript(messages: readonly ZapvolUIMessage[]): string {
  const lines: string[] = [];
  for (const msg of messages) {
    const role = msg.role.toUpperCase();
    for (const part of msg.parts) {
      const rendered = renderPart(part);
      if (rendered !== null) lines.push(`${role}: ${rendered}`);
    }
  }
  return lines.join("\n");
}

function renderPart(part: ZapvolMessagePart): string | null {
  const type = (part as { type?: unknown }).type;

  if (type === "text") {
    const text = (part as { text?: unknown }).text;
    return typeof text === "string" && text.length > 0 ? text : null;
  }

  if (isToolUIPart(part) && typeof type === "string" && type.startsWith("tool-")) {
    const toolName = type.slice("tool-".length);
    const input = (part as { input?: unknown }).input;
    const output = (part as { output?: unknown }).output;
    const inputStr = cap(stringifyValue(input), MAX_TOOL_INPUT_CHARS);
    if ((part as { state?: unknown }).state === "output-available") {
      return `[tool ${toolName}] input: ${inputStr} → output: ${cap(stringifyValue(output), MAX_TOOL_OUTPUT_CHARS)}`;
    }
    return `[tool ${toolName}] input: ${inputStr} (no output)`;
  }

  return null;
}
