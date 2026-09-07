/**
 * 在 replay 前应用工具注册的 normalize hook。典型用途是把已完成的 HITL 工具结果还原为 user-role 决定；
 * 未完成、无 hook 或返回 null 的 part 保持原样。
 */

import { isToolUIPart } from "ai";

import type { ToolNormalizeFn } from "./contracts";
import { deriveAddress, toolNameOf, type PartMessage, type UIPart } from "./part-message";
import { estimateTokens } from "./token-utils";

/** 应用 toolName 对应的 normalize hook；空 map 是 no-op。 */
export function normalizeParts(parts: PartMessage[], normalizers: Record<string, ToolNormalizeFn>): PartMessage[] {
  if (Object.keys(normalizers).length === 0) return parts;

  return parts.map((pm, i) => {
    if (pm.address.by !== "tool" || !isToolUIPart(pm.part)) return pm;
    // 归一化会孤立同一步的 signed reasoning，因此 undroppable part 必须保留结构。
    if (pm.undroppable) return pm;
    const toolName = toolNameOf(pm.part);
    const normalize = toolName ? normalizers[toolName] : undefined;
    if (!normalize) return pm;

    const input = ("input" in pm.part ? pm.part.input : undefined) as Record<string, unknown> | undefined;
    const output = (pm.part.state === "output-available" ? pm.part.output : undefined) as
      | Record<string, unknown>
      | undefined;
    if (output === undefined) return pm; // 未答 → 保留 tool part(仍是 live 交互)

    const text = normalize({ toolName: toolName as string, input: input ?? {}, output });
    if (text == null) return pm;

    // 使用统一寻址规则，确保长文本仍可作为稳定 summary anchor。
    const part = { type: "text", text } as UIPart;
    const tokens = estimateTokens(part);
    return {
      role: "user" as const,
      address: deriveAddress(part, tokens, `${i}:0`),
      tokens,
      part,
    };
  });
}
