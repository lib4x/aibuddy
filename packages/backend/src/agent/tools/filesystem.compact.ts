/**
 * Filesystem 工具压缩逻辑
 *
 * 核心原则：**保留工具 input/output 的 shape 不变**，只替换"内容型字段"的 value。
 *
 * 为什么：FsReadFileOutput 等类型是工具合同，被 LLM 模型、UI 组件、测试共同消费。
 * 压缩改 shape 会导致：
 *   (1) 同工具在同一对话里输出两套 schema，模型要在训练分布外适应
 *   (2) UI 组件（ToolComponentProps<FsReadFileOutput>）读字段时拿到 undefined
 *   (3) 新老历史消息的视觉/语义不一致
 *
 * 做法分两类：
 *   - content / diff 这种大段非结构化字段 → LLM 生成结构化摘要 → 渲染成 markdown 塞回原字段
 *   - files / matches / entries 这种结构化列表 → 直接 top-N 截断（列表本身就是摘要形式，
 *     让 LLM 挑哪 N 个的边际价值低；未来想升级为 LLM 排序再切，也不破坏 shape）
 *
 * 小数据的跳过判断在框架层统一做（compaction/tiers/tool.ts + compaction/round-precompact.ts），本文件不重复。
 */

import { z } from "zod";

import type { CompactContext, CompactHint, CompactResult } from "@zapvol/common";
import {
  TOOL_NAME_EDIT_FILE,
  TOOL_NAME_GLOB,
  TOOL_NAME_GREP,
  TOOL_NAME_LS,
  TOOL_NAME_READ_FILE,
  TOOL_NAME_WRITE_FILE,
} from "@zapvol/common/ai/constants";

import { buildCompactSystemPrompt, llmCompactOutput } from "./tool-compact-helpers";

// ============================================================================
// read_file —— content 字段 → LLM 摘要 markdown（shape 不变）
// ============================================================================

const readFileSummarySchema = z.object({
  purpose: z.string().describe("One sentence: what this file is for in the project."),
  keyIdentifiers: z
    .array(
      z.object({
        name: z.string().describe("Exact identifier name as it appears in the file."),
        line: z.number().int().describe("Line number where the identifier is defined."),
        kind: z.string().describe("function | class | constant | type | export | import | hook | component | other"),
      }),
    )
    .describe("Named definitions/exports the agent may want to re-read precisely. Preserve exact names."),
  outline: z.string().describe("One paragraph describing the file's content structure."),
});
type ReadFileSummary = z.infer<typeof readFileSummarySchema>;

function renderReadFileSummary(s: ReadFileSummary, output: Record<string, unknown>): string {
  const ids =
    s.keyIdentifiers.length > 0
      ? s.keyIdentifiers.map((k) => `- ${k.kind} \`${k.name}\` @ L${k.line}`).join("\n")
      : "_(none extracted)_";
  return [
    `[File content compacted — original: lines ${output.offset ?? 0}..${(output.offset as number ?? 0) + (output.linesRead as number ?? 0)} of ${output.totalLines ?? "?"}, ${output.size ?? "?"} bytes]`,
    ``,
    `## Purpose`,
    s.purpose,
    ``,
    `## Key Identifiers`,
    ids,
    ``,
    `## Outline`,
    s.outline,
  ].join("\n");
}

const READ_FILE_EXTRACTION = `  - purpose: one-sentence role of this file in the project.
  - keyIdentifiers: every notable named definition/export with its line number and kind.
    These are the anchors the agent uses to re-read precise lines — preserve exact names,
    never rename or paraphrase.
  - outline: one paragraph describing the file's structure.`;

async function compactReadFile(
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompactHint,
  ctx: CompactContext,
): Promise<CompactResult | undefined> {
  const systemPrompt = buildCompactSystemPrompt({
    toolPurpose: "compress a read_file tool result — summarize the file content.",
    extractionGoal: READ_FILE_EXTRACTION,
    level: hint.level,
  });
  const userContent = [
    `## Path: ${input.path}`,
    `## Metadata: totalLines=${output.totalLines}, linesRead=${output.linesRead}, size=${output.size}`,
    ``,
    `## Content`,
    typeof output.content === "string" ? output.content : JSON.stringify(output.content),
  ].join("\n");

  const llm = await llmCompactOutput({ ctx, schema: readFileSummarySchema, systemPrompt, userContent });

  // Shape 保留：所有字段照抄原 output，只把 content 换成摘要（或失败 marker）
  const summaryContent = llm
    ? renderReadFileSummary(llm, output)
    : `[File content compacted — LLM unavailable. Original: ${output.totalLines ?? "?"} lines, ${output.size ?? "?"} bytes. See offload path to re-read.]`;

  return { output: { ...output, content: summaryContent } };
}

// ============================================================================
// write_file —— input.content 字段 → LLM 摘要 markdown（shape 不变）
// ============================================================================

const writeFileSummarySchema = z.object({
  intent: z.string().describe("One sentence describing what was written."),
  structure: z.string().describe("Key sections/exports/structure of the written content."),
  notableIdentifiers: z
    .array(z.string())
    .max(12)
    .describe("Exported names, function signatures, or critical constants — preserved verbatim."),
});
type WriteFileSummary = z.infer<typeof writeFileSummarySchema>;

function renderWriteFileSummary(s: WriteFileSummary, contentLength: number): string {
  const ids = s.notableIdentifiers.length > 0 ? s.notableIdentifiers.map((n) => `\`${n}\``).join(", ") : "_(none)_";
  return [
    `[Write content compacted — original: ${contentLength} chars]`,
    ``,
    `## Intent`,
    s.intent,
    ``,
    `## Structure`,
    s.structure,
    ``,
    `## Notable Identifiers`,
    ids,
  ].join("\n");
}

const WRITE_FILE_EXTRACTION = `  - intent: one sentence summarizing what was written.
  - structure: key sections (imports, class/function definitions, config blocks, data shapes).
  - notableIdentifiers: exact names of anything exported or externally referenceable.`;

async function compactWriteFile(
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompactHint,
  ctx: CompactContext,
): Promise<CompactResult | undefined> {
  const content = typeof input.content === "string" ? input.content : "";

  const systemPrompt = buildCompactSystemPrompt({
    toolPurpose: "compress a write_file tool call — summarize what was written.",
    extractionGoal: WRITE_FILE_EXTRACTION,
    level: hint.level,
  });
  const userContent = [`## Path: ${input.path}`, `## Bytes: ${output.bytesWritten}`, ``, `## Content`, content].join(
    "\n",
  );

  const llm = await llmCompactOutput({ ctx, schema: writeFileSummarySchema, systemPrompt, userContent });

  const summaryContent = llm
    ? renderWriteFileSummary(llm, content.length)
    : `[Write content compacted — LLM unavailable. Original: ${content.length} chars. See offload path.]`;

  // Shape 保留：input.content 替换为摘要；output 不动（本来就小）
  return { input: { ...input, content: summaryContent } };
}

// ============================================================================
// edit_file —— output.diff → LLM 摘要；input.old/new_string → char count 占位
// ============================================================================

const editFileSummarySchema = z.object({
  editIntent: z.string().describe("One sentence describing what the edit accomplishes semantically."),
  beforeExcerpt: z.string().describe("Brief verbatim excerpt (≤ 80 chars) of the old content."),
  afterExcerpt: z.string().describe("Brief verbatim excerpt (≤ 80 chars) of the new content."),
});
type EditFileSummary = z.infer<typeof editFileSummarySchema>;

function renderEditFileSummary(s: EditFileSummary, output: Record<string, unknown>): string {
  return [
    `[Edit compacted — operationsApplied=${output.operationsApplied ?? "?"}, linesChanged=${output.linesChanged ?? "?"}]`,
    ``,
    `## Intent`,
    s.editIntent,
    ``,
    `## Before (excerpt)`,
    "```",
    s.beforeExcerpt,
    "```",
    ``,
    `## After (excerpt)`,
    "```",
    s.afterExcerpt,
    "```",
  ].join("\n");
}

const EDIT_FILE_EXTRACTION = `  - editIntent: one sentence summarizing the *semantic* change (what it accomplishes, not the syntax).
  - beforeExcerpt / afterExcerpt: short verbatim snippets (≤ 80 chars each) to preserve shape recall.`;

async function compactEditFile(
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompactHint,
  ctx: CompactContext,
): Promise<CompactResult | undefined> {
  const oldStr = typeof input.old_string === "string" ? input.old_string : "";
  const newStr = typeof input.new_string === "string" ? input.new_string : "";

  const systemPrompt = buildCompactSystemPrompt({
    toolPurpose: "compress an edit_file tool call — summarize the semantic change.",
    extractionGoal: EDIT_FILE_EXTRACTION,
    level: hint.level,
  });
  const userContent = [
    `## Path: ${input.path}`,
    ``,
    `## Old (${oldStr.length} chars)`,
    oldStr,
    ``,
    `## New (${newStr.length} chars)`,
    newStr,
    ``,
    `## Diff`,
    typeof output.diff === "string" ? output.diff : JSON.stringify(output.diff),
  ].join("\n");

  const llm = await llmCompactOutput({ ctx, schema: editFileSummarySchema, systemPrompt, userContent });

  const summaryDiff = llm
    ? renderEditFileSummary(llm, output)
    : `[Edit compacted — LLM unavailable. operationsApplied=${output.operationsApplied ?? "?"}, linesChanged=${output.linesChanged ?? "?"}.]`;

  // Shape 保留：
  //   - input.old_string / new_string: 精确串无法语义化摘要（摘要化它们会改变"这是原始字符串"的语义），
  //     退化为 char count 占位——与老版本一致
  //   - output.diff: 替换为 LLM 渲染的语义摘要
  return {
    input: {
      ...input,
      old_string: `[${oldStr.length} chars]`,
      new_string: `[${newStr.length} chars]`,
    },
    output: { ...output, diff: summaryDiff },
  };
}

// ============================================================================
// grep / glob / ls —— 纯结构化 top-N 截断（同步，无 LLM）
// ============================================================================
//
// 为什么不上 LLM：
//   - 输出本身就是结构化列表（files[] / matches[] / entries[]），"摘要"就是"挑代表样本"
//   - 列表项是精确 path / 行号，不是自由文本——LLM 复述只会损失精度
//   - 结构化截断已经保留了 totalMatches / totalCount 总数，agent 知道"还有多少没显示"

function compactGrep(
  _input: Record<string, unknown>,
  output: Record<string, unknown>,
): CompactResult {
  const matches = output.matches as unknown[] | undefined;
  const files = output.files as string[] | undefined;
  const counts = output.counts as unknown[] | undefined;
  return {
    output: {
      ...output,
      ...(files && { files: files.slice(0, 10) }),
      ...(matches && { matches: matches.slice(0, 5) }),
      ...(counts && { counts: counts.slice(0, 10) }),
    },
  };
}

function compactGlob(_input: Record<string, unknown>, output: Record<string, unknown>): CompactResult {
  const matches = output.matches as unknown[] | undefined;
  return {
    output: { ...output, ...(matches && { matches: matches.slice(0, 10) }) },
  };
}

function compactLs(_input: Record<string, unknown>, output: Record<string, unknown>): CompactResult {
  const entries = output.entries as unknown[] | undefined;
  return {
    output: { ...output, ...(entries && { entries: entries.slice(0, 10) }) },
  };
}

// ============================================================================
// Dispatcher
// ============================================================================

export async function compactFilesystemOutput(
  toolName: string,
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  hint: CompactHint,
  ctx: CompactContext,
): Promise<CompactResult | undefined> {
  switch (toolName) {
    case TOOL_NAME_READ_FILE:
      return compactReadFile(input, output, hint, ctx);
    case TOOL_NAME_WRITE_FILE:
      return compactWriteFile(input, output, hint, ctx);
    case TOOL_NAME_EDIT_FILE:
      return compactEditFile(input, output, hint, ctx);
    case TOOL_NAME_GREP:
      return compactGrep(input, output);
    case TOOL_NAME_GLOB:
      return compactGlob(input, output);
    case TOOL_NAME_LS:
      return compactLs(input, output);
    default:
      return undefined;
  }
}
