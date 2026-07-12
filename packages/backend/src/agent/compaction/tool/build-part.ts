/**
 * 把 ToolCompactedResult 套用到 tool part —— live (compactTools) + replay 共享 leaf,保 byte-identical。
 *
 * onToolCallFinish 直接调用此函数构造 ToolPart 写入 toolCompactions;compactTools / dropTools
 * 也用此函数构造 in-flight 压缩结果。Replay 时不再调用(toolCompactions 存的已是构造好的 ToolPart)。
 */

import type { DynamicToolUIPart, ToolUIPart } from "ai";

import type { ToolCompactedResult } from "../../tools";

/** 工具 part(static schema 工具 + dynamic MCP 工具)。 */
export type ToolPart = ToolUIPart | DynamicToolUIPart;

/** ToolCompactedResult + 沙箱 offload 路径(供 buildCompactedToolPart inline 提示 read_file 路径)。 */
export type CompactWithPath = ToolCompactedResult & { _offloadPath?: string };

export function buildCompactedToolPart(part: ToolPart, cached: CompactWithPath): ToolPart {
  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  const offloadPath = cached._offloadPath;
  const compactedInput = cached.input ?? rawInput;
  const compactedOutput = cached.output
    ? {
        ...cached.output,
        ...(offloadPath && {
          note: `Content compacted to save space. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);
}

/**
 * DROP 专用:把一个工具 part 换成**索引卡** —— 保留调用身份(toolName / toolCallId)与入参(通常是小的"做了什么"
 * 线索,如 url / path / query),只把大产物替成一条恢复提示(`view_tool_call(id)`,有 offload 再加 `read_file(path)`
 * + 产物尺寸)。与 `buildCompactedToolPart`(trim/llm 的削减态)并列,是 `kind:"drop"` 的落地形态:模型能一眼看出
 * "这里曾有个 X 工具、产物多大、要正文就 recover",而不是一行空白指针(见 [[project_compaction_context_tab]] 索引卡原则)。
 */
export function buildDroppedToolPart(part: ToolPart, opts: { offloadPath?: string; rawChars: number }): ToolPart {
  const toolCallId = (part as { toolCallId: string }).toolCallId;
  const recover = opts.offloadPath
    ? `view_tool_call("${toolCallId}") or read_file("${opts.offloadPath}")`
    : `view_tool_call("${toolCallId}")`;
  const note = `[output dropped to save space — ~${opts.rawChars} chars elided; recover with ${recover}]`;
  const rawInput = "input" in part ? part.input : undefined;
  return part.state === "output-available"
    ? ({ ...part, input: rawInput, output: { note } } as ToolPart)
    : ({ ...part, input: rawInput } as ToolPart);
}
