/**
 * The real `shrink` lever for v3 — built on the PURE per-tool compactor layer
 * (`toolRegistry.getCompactors()` → `ToolCompactFn`), NOT the storing `ToolCompactor` wrapper.
 *
 * The tool's own `compact` hook is store-agnostic (`(input, output, hint, ctx) → CompactResult`):
 * it knows how to shrink its output (deterministic slice for grep/glob/ls, LLM summary for
 * read/write/edit) and nothing about persistence. So v3 calls it directly, offloads the raw for
 * recovery, builds the compacted part, and returns a `LeverResult` — leaving STORAGE to `derive`
 * → the v3 snapshot store. No `task_tool_compaction` write, no `ToolCompactor` refactor, zero v1/v2
 * risk (this reuses only the shared, pure helpers those paths also use).
 */

import { isToolUIPart } from "ai";

import { toolRegistry } from "../../tools";
import type { CompactHint } from "../../tools";
import { TOOL_TRUNCATE_BUDGET } from "../config";
import { buildCompactedToolPart } from "../tool/build-part";
import type { CompactionDeps } from "../types";
import { estimateTokens, makeCompactContext } from "../utils/messages";
import { stringifyValue } from "../utils/text";
import type { DeriveDeps } from "./derive";
import type { UIPart } from "./part-message";

/** `tool-<name>` → `<name>`; null for non-static tools (dynamic-tool not shrinkable → falls to drop). */
function toolNameOf(part: UIPart): string | null {
  const type = (part as { type?: unknown }).type;
  if (typeof type === "string" && type.startsWith("tool-")) return type.slice("tool-".length);
  return null;
}

/**
 * Build the deps-coupled `shrink` lever. Returns null (→ derive drops instead) when the part isn't
 * a static tool part, has no registered compactor, or the compactor produces nothing.
 */
export function createToolShrink(deps: CompactionDeps): DeriveDeps["shrink"] {
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const hint: CompactHint = { budget: TOOL_TRUNCATE_BUDGET, level: "truncate" };

  return async (pm) => {
    if (pm.address.by !== "tool") return null; // only tool parts shrink; else derive drops
    const part = pm.part;
    if (!isToolUIPart(part)) return null;
    const toolName = toolNameOf(part);
    if (!toolName) return null;
    const compactor = compactors[toolName];
    if (!compactor) return null;

    const input = ("input" in part ? part.input : undefined) as Record<string, unknown> | undefined;
    const output = (part.state === "output-available" ? part.output : undefined) as Record<string, unknown> | undefined;

    let result;
    try {
      result = await compactor(input ?? {}, output ?? {}, hint, ctx);
    } catch {
      return null; // compactor failed → not shrinkable, derive drops
    }
    if (!result) return null;

    // Offload the raw I/O so the compacted placeholder can point at it for recovery (best-effort).
    const offloadRef = await deps.toolDataStore.write(part.toolCallId, stringifyValue({ input, output }));
    const compactedPart = buildCompactedToolPart(part, { ...result, _offloadPath: offloadRef ?? undefined });
    // Measure the compacted PART the same way `pm.tokens` (and every other part) is measured — as a
    // tool UI part, including tool framing. Estimating the bare `{input,output}` hits the ad-hoc
    // object branch (no framing) and systematically understates the part, which `derive` then trusts
    // in the budget sum → it can declare budget reached while the real payload is still over.
    const reducedTokens = estimateTokens(compactedPart);

    return {
      part: compactedPart as UIPart,
      snapshot: {
        kind: "part",
        // Coarse: the pure ToolCompactFn doesn't surface trim-vs-llm; precise labeling would need a
        // `CompactResult.method` field (deferred). Behaviorally this is the shrink (R3) path.
        method: "llm",
        part: compactedPart as UIPart,
        rawTokens: pm.tokens,
        reducedTokens,
        ...(offloadRef ? { offloadRef } : {}),
      },
    };
  };
}
