/**
 * Tool part 候选筛选 + replacement 套用 —— compactTools / dropTools 共享内部 helper。
 *
 * 候选规则:跳过 already-compacted(byCallId.has)+ 跳过小工具(size < TOOL_COMPACT_MIN)+
 * oldest-first 序。compactTools 用按体积保护(`selectCandidatesByBudget`),dropTools 用全集。
 */

import { isToolUIPart, type UIMessage } from "ai";

import { TOOL_COMPACT_MIN, TOOL_HARD_CEILING_RATIO, TOOL_PROTECT_RATIO } from "../config";
import { stringifyValue } from "../utils/text";
import type { ToolPart } from "./build-part";

/** tool part 在 UIMessage 列表中的位置。 */
export interface ToolPartRef {
  msgIdx: number;
  partIdx: number;
}

/** 估算 tool part 的 input + output 字符总量。 */
export function measurePartSize(part: ToolPart): number {
  const inputSize = "input" in part ? stringifyValue(part.input).length : 0;
  const outputSize = "output" in part ? stringifyValue(part.output).length : 0;
  return inputSize + outputSize;
}

/**
 * 收集 oldest-first 候选:`!excludeIds.has(toolCallId) && size ≥ TOOL_COMPACT_MIN`。
 *
 * 多个 excludeMaps 时取并集排除(Phase 3 用法:跳过 applied + pending 双 Map);
 * 单 Map 也兼容(drop 用法:跳过 applied)。
 * TOOL_COMPACT_MIN 单位 tokens;此处用 chars/4 近似换算。
 */
export function collectToolPartRefs(
  messages: UIMessage[],
  ...excludeMaps: ReadonlyMap<string, unknown>[]
): ToolPartRef[] {
  const tMinChars = TOOL_COMPACT_MIN * 4;
  const refs: ToolPartRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolUIPart(part)) continue;
      if (excludeMaps.some((m) => m.has(part.toolCallId))) continue;
      if (measurePartSize(part) < tMinChars) continue;
      refs.push({ msgIdx, partIdx });
    }
  }
  return refs;
}

/** ToolPartRef 在 replacements Map 中的字符串键。 */
export function refKey(ref: ToolPartRef): string {
  return `${ref.msgIdx}:${ref.partIdx}`;
}

/**
 * 应用 replacements(key = `${msgIdx}:${partIdx}`)到 messages。
 * 未触及的消息保留原引用(reference equality 友好,避免下游 re-render / re-tokenize)。
 */
export function applyPartReplacements(messages: UIMessage[], replacements: ReadonlyMap<string, ToolPart>): UIMessage[] {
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
  return result;
}

/**
 * 按"最后 N 个"保护:从 refs(oldest-first)取前 `length - n` 个作为候选,
 * 最后 n 个受保护。N ≤ 0 → 不保护(返回全集)。N ≥ refs.length → 空候选。
 *
 * step-level 保护语义(S_{n-N});Phase 5a 用此切分,5b 击穿时绕过。
 */
export function excludeLastN(refs: ToolPartRef[], n: number): ToolPartRef[] {
  if (n <= 0) return refs;
  if (n >= refs.length) return [];
  return refs.slice(0, refs.length - n);
}

/** Extract tool name from a `tool-<name>` part type. Returns "unknown" if not recognisable. */
export function extractToolName(part: ToolPart): string {
  const t = (part as { type?: unknown }).type;
  if (typeof t === "string" && t.startsWith("tool-")) return t.slice("tool-".length);
  return "unknown";
}

/** Pull `_offloadPath` if buildCompactedToolPart left one on the compacted output, else null. */
export function extractOffloadPath(part: ToolPart): string | null {
  const output = (part as { output?: unknown }).output;
  if (output && typeof output === "object" && "_offloadPath" in output) {
    const ref = (output as { _offloadPath?: unknown })._offloadPath;
    return typeof ref === "string" ? ref : null;
  }
  return null;
}

/**
 * 按体积圈选候选:倒序累加 size,在 keepBudget 内且未破硬顶 → 保护集;其余 → 候选集。
 * keepBudget 耗尽后继续走,让前面的硬顶越界 tool 也能正确归类。返回保持 oldest-first。
 */
export function selectCandidatesByBudget(refs: ToolPartRef[], messages: UIMessage[], trigger: number): ToolPartRef[] {
  // trigger tokens、measurePartSize chars;chars ≈ tokens × 4
  const keepBudgetChars = Math.floor(trigger * TOOL_PROTECT_RATIO * 4);
  const hardCeilingChars = Math.floor(trigger * TOOL_HARD_CEILING_RATIO * 4);

  const protectedIdx = new Set<number>();
  let protectedSize = 0;

  for (let i = refs.length - 1; i >= 0; i--) {
    const part = messages[refs[i].msgIdx].parts[refs[i].partIdx] as ToolPart;
    const size = measurePartSize(part);
    if (size > hardCeilingChars) continue; // 硬顶越界:永不保护
    if (protectedSize + size > keepBudgetChars) continue;
    protectedSize += size;
    protectedIdx.add(i);
  }

  return refs.filter((_, i) => !protectedIdx.has(i));
}
