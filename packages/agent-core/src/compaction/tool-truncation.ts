/**
 * 工具数据梯度截断（Tool Truncation）
 *
 * 保留最近 N 个 tool parts 完整，从最旧开始逐个截断。
 * 每截断一个后检查是否低于预算，够了就停。
 * 跳过已处理的 toolCallId，累计节省量到 TruncationState。
 */

import type { UIMessage } from "ai";

import type { CompressHint } from "@zapvol/common";

import { getToolCompactors, type ToolCompactor } from "../tools";
import { TOOL_KEEP_RECENT, TOOL_TRUNCATE_CHARS } from "./config";
import { offloadToolOutput } from "./offload";
import type { CompactionDeps, TruncationState } from "./types";
import { stringifyValue } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 梯度截断：保留最近 N 个 tool parts 完整，从最旧开始逐个截断。
 *
 * @param messages     可压缩区域的 UIMessage
 * @param deps         压缩依赖
 * @param state        截断状态（跨步骤持久化：已处理的 toolCallId + 累计节省量）
 * @param currentTokens 当前 inputTokens
 * @param budget       预算（contextWindow × 0.8）
 * @returns result — 截断后的 UIMessage，tokensAfter — 截断后的 token 数
 */
export async function truncateTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: TruncationState,
  currentTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  // 收集未处理的 tool parts（从旧到新）
  const refs: ToolPartRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolPart(part)) continue;
      if (state.tools.has((part as { toolCallId: string }).toolCallId)) continue;
      refs.push({ msgIdx, partIdx });
    }
  }

  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 保留最近 N 个不截断，其余为候选
  const candidates = refs.slice(0, Math.max(0, refs.length - TOOL_KEEP_RECENT));
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 从最旧开始逐个截断，够了就停
  const compactors = getToolCompactors();
  const replacements = new Map<string, UIMessage["parts"][number]>();
  let tokens = currentTokens;

  for (const ref of candidates) {
    if (tokens <= budget) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx];
    const beforeSize = measurePartSize(part);

    const compacted = await compactToolPart(part, compactors, deps);
    if (compacted === part) continue;

    replacements.set(`${ref.msgIdx}:${ref.partIdx}`, compacted);
    state.tools.add((part as { toolCallId: string }).toolCallId);
    const reduction = Math.floor((beforeSize - measurePartSize(compacted)) / 4);
    state.totalReduction += reduction;
    tokens -= reduction;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens };

  // 应用替换
  const result: UIMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") {
      result.push(msg);
      continue;
    }

    let changed = false;
    const newParts = msg.parts.map((part, partIdx) => {
      const replacement = replacements.get(`${msgIdx}:${partIdx}`);
      if (replacement) {
        changed = true;
        return replacement;
      }
      return part;
    });

    result.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return { result, tokensAfter: tokens };
}

// ============================================================================
// 内部函数
// ============================================================================

/** tool part 在 UIMessage 列表中的位置 */
interface ToolPartRef {
  msgIdx: number;
  partIdx: number;
}

/** 判断 UIMessage part 是否为 tool part */
export function isToolPart(part: UIMessage["parts"][number]): boolean {
  return part.type.startsWith("tool-") && "toolCallId" in part;
}

/** 估算 tool part 的 input + output 字符总量 */
function measurePartSize(part: UIMessage["parts"][number]): number {
  const inputSize = "input" in part ? stringifyValue((part as { input: unknown }).input).length : 0;
  const outputSize = "output" in part ? stringifyValue((part as { output: unknown }).output).length : 0;
  return inputSize + outputSize;
}

/** 压缩单个 tool part：落盘 → ServerToolConfig.compact 或 fallback */
async function compactToolPart(
  part: UIMessage["parts"][number],
  compactors: Record<string, ToolCompactor>,
  deps: CompactionDeps,
): Promise<UIMessage["parts"][number]> {
  const toolName = "toolName" in part ? (part as { toolName: string }).toolName : "unknown";
  const hasOutput = "output" in part && "state" in part && part.state === "output-available";
  const rawInput = "input" in part ? (part as { input: unknown }).input : undefined;
  const rawOutput = hasOutput ? (part as { output: unknown }).output : undefined;

  const inputStr = rawInput !== undefined ? stringifyValue(rawInput) : "";
  const outputStr = rawOutput !== undefined ? stringifyValue(rawOutput) : "";
  if (inputStr.length <= TOOL_TRUNCATE_CHARS && outputStr.length <= TOOL_TRUNCATE_CHARS) return part;

  // 落盘完整数据
  const toolCallId = (part as { toolCallId: string }).toolCallId;
  const filePath = await offloadToolOutput(
    deps.storage,
    deps.taskId,
    toolCallId,
    JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
  );
  if (!filePath) return part;

  // ServerToolConfig.compact 钩子 → fallback
  const compactor: ToolCompactor | undefined = compactors[toolName];
  const hint: CompressHint = { budget: TOOL_TRUNCATE_CHARS, level: "summary" };
  const compactResult = compactor?.(
    (rawInput ?? {}) as Record<string, unknown>,
    (rawOutput ?? {}) as Record<string, unknown>,
    hint,
  );

  const offloadRef = `\n[Full data saved to: ${filePath}. Use read_file to retrieve if needed.]`;
  const inputNeedsCompact = inputStr.length > TOOL_TRUNCATE_CHARS;
  const outputNeedsCompact = outputStr.length > TOOL_TRUNCATE_CHARS;

  let compactedInput: unknown = rawInput;
  let compactedOutput: unknown = rawOutput;

  if (compactResult) {
    if (compactResult.input && inputNeedsCompact) compactedInput = compactResult.input;
    if (compactResult.output && outputNeedsCompact) compactedOutput = stringifyValue(compactResult.output) + offloadRef;
  } else {
    if (inputNeedsCompact) compactedInput = { summary: `${toolName} call`, offloadPath: filePath };
    if (outputNeedsCompact) compactedOutput = `[${toolName} output truncated]` + offloadRef;
  }

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as typeof part)
    : ({ ...part, input: compactedInput } as typeof part);
}
