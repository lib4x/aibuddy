/**
 * Tool part 候选筛选 + replacement 套用 —— dropTools 用的内部 helper。
 *
 * 候选规则:跳过小工具(size < TOOL_COMPACT_MIN)+ oldest-first 序。
 */

import { isToolUIPart, type UIMessage } from "ai";

import { stringifyValue } from "../../utils/text";
import { TOOL_COMPACT_MIN } from "../config";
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

