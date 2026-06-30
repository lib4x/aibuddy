/**
 * Minimal Map-free drop fallback —— the last guard before context overflow.
 *
 * When applying the stored compacted forms (createToolCompactor) still leaves the
 * step over trigger, drop tool OUTPUTS oldest-first — replace with a ~150-token
 * placeholder + offload the raw — until under trigger. No recency carve-out: the
 * swap leg above owns which compacted forms to keep; drop is the unconditional floor.
 *
 * Pure on (messages, budget) — no in-memory state, no audit. The placeholder's
 * recovery hint points at the offloaded raw via read_file.
 */

import type { UIMessage } from "ai";

import type { CompactionDeps } from "../types";
import type { ToolPart } from "./build-part";
import { applyPartReplacements, collectToolPartRefs, measurePartSize, refKey } from "./candidates";

export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  currentTokens: number,
  trigger: number,
): Promise<{
  result: UIMessage[];
  tokensAfter: number;
  droppedCount: number;
  /** Which toolCallIds were dropped this call. */
  droppedToolCallIds: string[];
}> {
  const refs = collectToolPartRefs(messages);
  if (refs.length === 0) {
    return { result: messages, tokensAfter: currentTokens, droppedCount: 0, droppedToolCallIds: [] };
  }

  const log = deps.logger.child({ module: "tool-drop" });
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  const droppedToolCallIds: string[] = [];

  for (const ref of refs) {
    if (tokens <= trigger) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // best-effort offload; failure → placeholder loses recovery path but never blocks drop.
    const hasOutput = part.state === "output-available";
    const rawInput = "input" in part ? part.input : undefined;
    const rawOutput = hasOutput ? part.output : undefined;
    let offloadRef: string | null = null;
    try {
      offloadRef = await deps.toolDataStore.write(
        part.toolCallId,
        JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
      );
    } catch (error) {
      // Storage failure must NOT block compaction — the prompt is already at ceiling.
      deps.logger.warn("compaction.offload_write_failed", {
        taskId: deps.taskId,
        toolCallId: part.toolCallId,
        error,
      });
    }

    const entry = makeDropToolCacheEntry(part.toolCallId, offloadRef);
    const compactedPart: ToolPart = hasOutput
      ? ({ ...part, input: entry.input, output: entry.output } as ToolPart)
      : ({ ...part, input: entry.input } as ToolPart);
    const sizeAfter = measurePartSize(compactedPart);
    tokens -= Math.max(0, Math.floor((sizeBefore - sizeAfter) / 4));

    replacements.set(refKey(ref), compactedPart);
    droppedToolCallIds.push(part.toolCallId);
  }

  if (replacements.size === 0) {
    return { result: messages, tokensAfter: tokens, droppedCount: 0, droppedToolCallIds: [] };
  }

  log.info("compaction.tools_dropped", {
    taskId: deps.taskId,
    droppedCount: droppedToolCallIds.length,
    tokensBefore: currentTokens,
    tokensAfter: tokens,
    reduction: currentTokens - tokens,
  });

  return {
    result: applyPartReplacements(messages, replacements),
    tokensAfter: tokens,
    droppedCount: droppedToolCallIds.length,
    droppedToolCallIds,
  };
}

/**
 * 工具部件 drop 缓存条目。占位 ~150-200 tokens,节省比 > 90%。
 */
export function makeDropToolCacheEntry(
  toolCallId: string,
  offloadPath: string | null,
): { input: Record<string, unknown>; output: Record<string, unknown>; _offloadPath?: string } {
  const recovery = offloadPath
    ? `Use read_file("${offloadPath}") to retrieve original tool data if needed.`
    : `Original tool data unavailable (offload write failed).`;

  return {
    input: {
      _truncated: true,
      _summary: `[INPUT TRUNCATED] Original input dropped by drop fallback. ${recovery}`,
    },
    output: {
      _dropped: true,
      _summary:
        `[TOOL OUTPUT DROPPED] toolCallId=${toolCallId}. Context budget exceeded; ` +
        `dropped by drop fallback. ${recovery}`,
    },
    ...(offloadPath ? { _offloadPath: offloadPath } : {}),
  };
}
