/**
 * 「按工具自身定义压缩单个工具输出」的唯一 source of truth。
 *
 * 两个 compaction 引擎压缩工具输出的方式完全一致 —— 都走工具注册的
 * `ToolCompactFn`（`toolRegistry.getCompactors()`）：grep/glob/ls 用确定性切片，
 * read/write/edit 用 LLM summary 等。该逻辑归工具所有；引擎不得各自重造或产生分歧。
 * 本模块即这份共享机制；引擎间的唯一差异在于结果 persist 到何处（v1 → `task_tool_compaction`；
 * v3 → snapshot store）以及如何计量 token。
 *
 * 纯机制、零策略：它不决定何时压缩、是否套用结果、也不决定存到哪里。它查出工具的 compactor、
 * 运行它、把 raw I/O offload 出去以备回取，并返回压缩后的 part。当 part 不是可压缩的工具 part
 * 时返回 null（非工具 / 无注册 compactor / compactor 无产出 / compactor 抛错）。
 */

import { isToolUIPart } from "ai";

import { getLogger } from "../../../logger";
import { toolRegistry } from "../../tools";
import type { CompactionDeps } from "../types";
import { createCompactionLlm } from "../utils/messages";
import { stringifyValue } from "../utils/text";
import { buildCompactedToolPart, type ToolPart } from "./build-part";

const log = getLogger("tool-compaction");

/** `tool-<name>` → `<name>`；dynamic / 非 static part 返回 null（不可 shrink）。 */
function toolNameOf(part: ToolPart): string | null {
  const type = (part as { type?: unknown }).type;
  if (typeof type === "string" && type.startsWith("tool-")) return type.slice("tool-".length);
  return null;
}

export interface CompactedTool {
  /** 压缩后的工具 part，可直接存储 / project。 */
  compactedPart: ToolPart;
  /** raw I/O offload 到的沙箱路径（供 `read_file` 回取）；offload 失败则为 null。 */
  offloadRef: string | null;
  /** 工具名（按工具 persist 的调用方需要；v3 忽略）。 */
  toolName: string;
  /** 压缩手段(trim / llm)—— 工具自报(`ToolCompactResult.method`),缺省 trim。透传给 v3 快照的 `method` 作审计。 */
  method: "trim" | "llm";
}

/**
 * 基于 `deps` 构建共享的 tool-part compactor。返回的函数对单个 part 运行工具自身的
 * compactor；`signal` 用于取消（可能走 LLM 的）压缩 —— v1 的 eager driver 会传入它，
 * 让 task abort 能杀掉 in-flight 的 precompaction；v3 不传。
 */
export function createToolPartCompactor(deps: CompactionDeps) {
  const compactors = toolRegistry.getCompactors();

  return async function compactToolPart(part: ToolPart, signal?: AbortSignal): Promise<CompactedTool | null> {
    if (!isToolUIPart(part)) return null;
    const toolName = toolNameOf(part);
    if (!toolName) return null;
    // MCP / 未注册工具经 getCompactors 的 Proxy fallback 解析；仍缺失 → 跳过。
    const compactor = compactors[toolName];
    if (!compactor) return null;

    const input = ("input" in part ? part.input : undefined) as Record<string, unknown> | undefined;
    const output = (part.state === "output-available" ? part.output : undefined) as Record<string, unknown> | undefined;

    // 每次按需绑定 llm，把本次的 signal 闭包进去(v1 eager driver 传入,可杀 in-flight 压缩;v3 不传)。
    const llm = createCompactionLlm(deps, signal);
    let result;
    try {
      result = await compactor({ toolName, input: input ?? {}, output: output ?? {}, llm });
    } catch (error) {
      log.warn("tool_compaction.compact_failed", { taskId: deps.taskId, toolCallId: part.toolCallId, toolName, error });
      return null;
    }
    if (!result) return null;

    // Offload raw I/O，让压缩后的占位符能指向它以备回取（best-effort）。
    const offloadRef = await deps.toolDataStore.write(part.toolCallId, stringifyValue({ input, output }));
    const compactedPart = buildCompactedToolPart(part, { ...result, _offloadPath: offloadRef ?? undefined });
    return { compactedPart, offloadRef, toolName, method: result.method ?? "trim" };
  };
}
