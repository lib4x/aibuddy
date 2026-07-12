/**
 * 「按工具自身定义压缩单个工具输出」的唯一 source of truth。
 *
 * 压缩工具输出走工具注册的 `ToolCompactFn`（`toolRegistry.getCompactors()`）：grep/glob/ls 用确定性
 * 切片，read/write/edit 用首尾截断等。该逻辑归工具所有；本模块即这份机制。结果 persist 到
 * `task_tool_compaction`（durable store）。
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
import { buildCompactedToolPart, buildDroppedToolPart, type ToolPart } from "./build-part";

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
  /** 工具名（按工具 persist 的调用方需要）。 */
  toolName: string;
  /** 压缩手段(trim / llm / drop)—— 取自工具的 `ToolCompactedResult.kind`。透传给快照的 `method` 作审计。 */
  method: "trim" | "llm" | "drop";
}

/**
 * 基于 `deps` 构建共享的 tool-part compactor。返回的函数对单个 part 运行工具自身的
 * compactor；`signal` 用于取消（可能走 LLM 的）压缩 —— eager driver（`onToolExecutionEnd`）传入它，
 * 让 task abort 能杀掉 in-flight 的 precompaction。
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

    // 每次按需绑定 llm，把本次的 signal 闭包进去(eager driver 传入,可杀 in-flight 压缩)。
    const llm = createCompactionLlm(deps, signal);
    let result;
    try {
      result = await compactor({ toolName, input: input ?? {}, output: output ?? {}, llm });
    } catch (error) {
      log.warn("tool_compaction.compact_failed", { taskId: deps.taskId, toolCallId: part.toolCallId, toolName, error });
      return null;
    }
    // 工具声明跳过 → 无削减形态 → reduceToBudget skip(不动它,不再回落 drop)。
    if (result.kind === "skip") return null;

    // 工具**显式声明产物可弃** → 索引卡 + 无条件 offload(恢复靠 view_tool_call / read_file,必须留裸 I/O)。
    if (result.kind === "drop") {
      const offloadRef = await deps.toolDataStore.write(part.toolCallId, stringifyValue({ input, output }));
      const rawChars = output != null ? stringifyValue(output).length : 0;
      const compactedPart = buildDroppedToolPart(part, { offloadPath: offloadRef ?? undefined, rawChars });
      return { compactedPart, offloadRef, toolName, method: "drop" };
    }

    // presence-driven:工具压缩输出已带 `note`(自管恢复,如 view_skill 的重读指针)→ 跳过 offload、
    // 也不让 build-part 再盖一道 read_file note;raw I/O 本就可经该 note 原生重取,offload 是重复存储。
    // 无 `note`(现有多数工具)→ 照旧 offload + build-part 盖 read_file note。
    //
    // ⚠ 契约:`note` 是**保留字段** —— 工具的 `compact()` 输出里出现 `note` 就等于声明"我自管恢复、别 offload"。
    // 不要为其它用途(状态/注解)往压缩输出里塞名为 `note` 的字段:那会静默跳过 offload,raw I/O 变不可恢复。
    const selfRecovers = result.output != null && "note" in result.output;
    const offloadRef = selfRecovers
      ? null
      : await deps.toolDataStore.write(part.toolCallId, stringifyValue({ input, output }));
    const compactedPart = buildCompactedToolPart(part, { ...result, _offloadPath: offloadRef ?? undefined });
    // kind 已收窄为 "trim" | "llm"(skip 与 drop 上面已各自返回),直接作为审计 method。
    return { compactedPart, offloadRef, toolName, method: result.kind };
  };
}
