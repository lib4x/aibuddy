/**
 * 把 CompactResult 套用到 tool part —— live (compactTools) + replay 共享 leaf,保 byte-identical。
 *
 * onToolCallFinish 直接调用此函数构造 ToolPart 写入 toolCompactions;compactTools / dropTools
 * 也用此函数构造 in-flight 压缩结果。Replay 时不再调用(toolCompactions 存的已是构造好的 ToolPart)。
 */

import type { DynamicToolUIPart, ToolUIPart } from "ai";

import type { CompactResult as ToolCompactResult } from "../../../tools/types";

/** 工具 part(static schema 工具 + dynamic MCP 工具)。 */
export type ToolPart = ToolUIPart | DynamicToolUIPart;

/** CompactResult + 沙箱 offload 路径(供 buildCompactedToolPart inline 提示 read_file 路径)。 */
export type CompactWithPath = ToolCompactResult & { _offloadPath?: string };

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
          _compacted: `Content has been compacted. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);
}
