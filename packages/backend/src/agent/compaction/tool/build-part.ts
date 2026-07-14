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
 * DROP 落地形态 —— **真清理**。把工具 part 换成一个极简的**合法空壳**:保留调用身份(toolName / toolCallId)以维持
 * tool-call/result 配对,但 input 与 output 内容**全部 elide** 成一句标记。与 `buildCompactedToolPart`(trim/llm 的
 * 削减态,保要点 + offload 可恢复)并列,是 `kind:"drop"` 的落地形态,语义正相反:**不 offload、不给 `view_tool_call`**。
 *
 * drop 是工具**显式声明**"本次产物用过即弃、无需找回"(如 reflect 的一次性反思)。裸内容仍在不可变的 `task_message`
 * 里供 admin / replay,但模型侧彻底消失、也无从召回。保留合法 tool pair(而非物理删除)是刻意的:删掉整个 part 会弄孤
 * signed-reasoning 签名 / tool_result 配对,空壳则结构不变、往返保真。
 */
export function buildDroppedToolPart(part: ToolPart): ToolPart {
  const note = "[discarded to save context — used-up tool output, not retained]";
  return part.state === "output-available"
    ? ({ ...part, input: {}, output: { note } } as ToolPart)
    : ({ ...part, input: {} } as ToolPart);
}
