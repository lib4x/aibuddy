/**
 * Filesystem 工具压缩逻辑 —— **确定性,零 LLM**。
 *
 * 核心洞察:**文件是活的可重读源**。read/write/edit 的载荷就是磁盘上的文件,恢复 = `read_file(path)` 拿**当前**
 * 版本;历史快照通常已过时(文件被后续 edit 改过),回取它反而误导。所以:
 *   - 不花 LLM 去"理解"一份可重读的文件(realtime beats ledger);首尾截断给一瞥即可。
 *   - **不 offload、不给 view_tool_call** —— 恢复走文件自己的 path。压缩结果带 `note` → createToolPartCompactor 的
 *     presence-driven 逻辑自动跳过 offload(与 view_skill 自恢复同机制)。view_tool_call/offload 只服务
 *     browser / 搜索 / shell / 子代理这类"快照即唯一记录"的工具。
 *
 * shape 不变(工具合同被 LLM / UI / 测试共同消费):只替换内容型字段的 value(content / diff / old_string /
 * new_string),结构字段(path / totalLines / size / 计数)原样保留做锚点,并加一个 `note` 恢复提示。
 *
 * grep / glob / ls 本就是结构化 top-N 截断(列表即摘要形式)。小数据的跳过判断在框架层统一做。
 */

import {
  TOOL_NAME_EDIT_FILE,
  TOOL_NAME_GLOB,
  TOOL_NAME_GREP,
  TOOL_NAME_LS,
  TOOL_NAME_READ_FILE,
  TOOL_NAME_WRITE_FILE,
} from "@aibuddy/common/ai/constants";

import { compacted, skipCompaction } from "./tool-compact-helpers";
import type { ToolCompactParams } from "./types";

// 首尾保留的行数 —— 一瞥用(顶部 imports/定义 + 尾部收尾),细节 read_file 重读。
const HEAD_LINES = 50;
const TAIL_LINES = 30;

/** 按行首尾截断:≤ HEAD+TAIL 原样返回;否则保首 HEAD + 尾 TAIL,中段标注省略量。 */
function headTail(text: string): string {
  const lines = text.split("\n");
  if (lines.length <= HEAD_LINES + TAIL_LINES) return text;
  const omitted = lines.length - HEAD_LINES - TAIL_LINES;
  return [
    ...lines.slice(0, HEAD_LINES),
    `…[${omitted} lines truncated — read_file for the full current file]…`,
    ...lines.slice(-TAIL_LINES),
  ].join("\n");
}

/** 文件恢复提示:重读**当前**文件,而非回取历史快照(带 `note` 键 → createToolPartCompactor 跳过 offload)。 */
function recoverNote(path: unknown): string {
  const p = typeof path === "string" ? path : "the file";
  return `Content truncated to head/tail. Re-read the full CURRENT file with read_file("${p}") — not a historical snapshot (the file may have changed since).`;
}

// read_file —— content 首尾截断;path/totalLines/size 保留做锚。
function compactReadFile(input: Record<string, unknown>, output: Record<string, unknown>) {
  const content = typeof output.content === "string" ? output.content : "";
  return compacted({
    output: { ...output, content: headTail(content), note: recoverNote(input.path) },
    kind: "trim",
  });
}

// write_file —— 大在 input.content:首尾截断;output(小)加恢复 note。
function compactWriteFile(input: Record<string, unknown>, output: Record<string, unknown>) {
  const content = typeof input.content === "string" ? input.content : "";
  return compacted({
    input: { ...input, content: headTail(content) },
    output: { ...output, note: recoverNote(input.path) },
    kind: "trim",
  });
}

// edit_file —— old/new 精确串退化为字符计数占位;diff 首尾截断;output 加恢复 note。
function compactEditFile(input: Record<string, unknown>, output: Record<string, unknown>) {
  const oldStr = typeof input.old_string === "string" ? input.old_string : "";
  const newStr = typeof input.new_string === "string" ? input.new_string : "";
  const diff = typeof output.diff === "string" ? output.diff : "";
  return compacted({
    input: { ...input, old_string: `[${oldStr.length} chars]`, new_string: `[${newStr.length} chars]` },
    output: { ...output, diff: headTail(diff), note: recoverNote(input.path) },
    kind: "trim",
  });
}

// ============================================================================
// grep / glob / ls —— 纯结构化 top-N 截断(列表即摘要;保总数,agent 知道还有多少没显示)
// ============================================================================

function compactGrep(output: Record<string, unknown>) {
  const matches = output.matches as unknown[] | undefined;
  const files = output.files as string[] | undefined;
  const counts = output.counts as unknown[] | undefined;
  return compacted({
    output: {
      ...output,
      ...(files && { files: files.slice(0, 10) }),
      ...(matches && { matches: matches.slice(0, 5) }),
      ...(counts && { counts: counts.slice(0, 10) }),
    },
  });
}

function compactGlob(output: Record<string, unknown>) {
  const matches = output.matches as unknown[] | undefined;
  return compacted({ output: { ...output, ...(matches && { matches: matches.slice(0, 10) }) } });
}

function compactLs(output: Record<string, unknown>) {
  const entries = output.entries as unknown[] | undefined;
  return compacted({ output: { ...output, ...(entries && { entries: entries.slice(0, 10) }) } });
}

// ============================================================================
// Dispatcher —— 全部确定性,不再需要 `llm`(故不解构它)。
// ============================================================================

export function compactFilesystemOutput({ toolName, input, output }: ToolCompactParams) {
  switch (toolName) {
    case TOOL_NAME_READ_FILE:
      return compactReadFile(input, output);
    case TOOL_NAME_WRITE_FILE:
      return compactWriteFile(input, output);
    case TOOL_NAME_EDIT_FILE:
      return compactEditFile(input, output);
    case TOOL_NAME_GREP:
      return compactGrep(output);
    case TOOL_NAME_GLOB:
      return compactGlob(output);
    case TOOL_NAME_LS:
      return compactLs(output);
    default:
      return skipCompaction;
  }
}
