/**
 * 极简的无 Map drop fallback —— context overflow 前的最后一道 guard。
 *
 * 当套用已存的压缩态（createToolCompactor）后 step 仍超 trigger 时，oldest-first
 * 地 drop 工具 OUTPUT —— 换成 ~150-token 占位符 + offload raw —— 直到降到 trigger 以下。
 * 不做 recency 豁免：上层的 swap 腿负责决定保留哪些压缩态；drop 是无条件的底线。
 *
 * 对 (messages, budget) 纯函数 —— 无内存状态、无 audit。占位符的回取提示经 read_file
 * 指向 offload 出去的 raw。
 */

import type { UIMessage } from "ai";

import { getLogger } from "../../../logger";
import type { CompactionDeps } from "../types";
import type { ToolPart } from "./build-part";
import { applyPartReplacements, collectToolPartRefs, measurePartSize, refKey } from "./candidates";

const log = getLogger("tool-drop");

export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  currentTokens: number,
  trigger: number,
): Promise<{
  result: UIMessage[];
  tokensAfter: number;
  droppedCount: number;
  /** 本次调用 drop 了哪些 toolCallId。 */
  droppedToolCallIds: string[];
}> {
  const refs = collectToolPartRefs(messages);
  if (refs.length === 0) {
    return { result: messages, tokensAfter: currentTokens, droppedCount: 0, droppedToolCallIds: [] };
  }

  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  const droppedToolCallIds: string[] = [];

  for (const ref of refs) {
    if (tokens <= trigger) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // best-effort offload；失败 → 占位符丢掉回取路径，但绝不阻塞 drop。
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
      // 存储失败绝不能阻塞 compaction —— prompt 已经到顶了。
      log.warn("compaction.offload_write_failed", {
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
