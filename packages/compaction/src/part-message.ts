/** Flat, content-addressed working representation used by the compaction pipeline. */

import { createHash } from "node:crypto";
import {
  generateId,
  isToolUIPart,
  type DynamicToolUIPart,
  type ModelMessage,
  type ToolUIPart,
  type UIMessage,
} from "ai";

import { estimateTokens, toModelMessages as uiMessagesToModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

/**
 * 一个消息 part,由 AI SDK 产出(text | tool | reasoning | file | step-start | …)。默认泛型下
 * `UIMessage["parts"][number]` 会漏掉 tool part,故把它们并回来。
 */
export type UIPart = UIMessage["parts"][number] | ToolUIPart | DynamicToolUIPart;

/** Tool IDs and content hashes are stable; ephemeral positions are never persisted or used as summary anchors. */
export type PartAddress =
  | { by: "tool"; toolCallId: string }
  | { by: "content"; hash: string }
  | { by: "ephemeral"; at: `${number}:${number}` };

/** SDK part plus the addressing and ordering data used during compaction. */
export interface PartMessage {
  role: "user" | "assistant";
  address: PartAddress;
  tokens: number;
  part: UIPart;
  /** Model-generation boundary, used for recent-step protection and aligned reduction. */
  stepIdx?: number;
  /** Structural removal would invalidate a signed reasoning step; in-place shrinking remains safe. */
  undroppable?: boolean;
}

/**
 * 低于此 token 数的文本 part 按 `by: "ephemeral"` 而非 `by: "content"` 寻址。短串("ok"、"continue"、"yes")在 hash
 * 下会碰撞,且从不值得压缩,故不让它们进内容寻址,避免在我们从不碰的 part 上产生 hash 碰撞。
 */
export const ADDRESS_CANDIDATE_MIN_TOKENS = 300;

/**
 * 为内容 hash 规范化文本 —— 幂等(`f(f(x)) === f(x)`)。抹平 UIMessage↔ModelMessage 往返带来的空白抖动,使同一逻辑
 * 文本从任一源都 hash 出相同值。刻意最小化(换行 + trim);结构差异(相邻文本合并)在 reconstruct 处理,不在这里。
 * 往返保真测试(roundup-fidelity)是「这够不够」的裁判。
 */
export function canonicalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

/**
 * 文本块的内容 hash —— sha256 截成 16 位十六进制(64-bit;对一段对话的 part 数足够,非对抗场景)。它是 缓存 / 地址
 * key,不是安全原语。内部会规范化,调用方忘不了。
 */
export function hashText(text: string): string {
  return createHash("sha256").update(canonicalizeText(text)).digest("hex").slice(0, 16);
}

/**
 * 为一个 part 推导地址 —— **分类**寻址方案并**计算**地址(是真计算,不是投影):
 *   - tool part          → `by: "tool"`(toolCallId)
 *   - text ≥ MIN tokens   → `by: "content"`(内容 hash)
 *   - 其余一切            → `by: "ephemeral"`(`at`,如 `${msgIdx}:${partIdx}`)
 *
 * `tokens` 由调用方(后端 token 估算器)传入,使本函数保持纯。`at` 是位置寻址 part(短文本 / reasoning / file / step-start)用的位置 key。
 */
export function deriveAddress(part: UIPart, tokens: number, at: `${number}:${number}`): PartAddress {
  // `isToolUIPart` 运行时同时覆盖 静态(`tool-*`)与 动态(`dynamic-tool`)part,两种变体都带 `toolCallId`。
  if (isToolUIPart(part)) return { by: "tool", toolCallId: part.toolCallId };
  if (part.type === "text" && tokens >= ADDRESS_CANDIDATE_MIN_TOKENS) {
    return { by: "content", hash: hashText(part.text) };
  }
  return { by: "ephemeral", at };
}

/** 地址的稳定字符串 key —— 用作 replay / store map 的 key。对整个 union 全覆盖。 */
export function addressKey(address: PartAddress): string {
  switch (address.by) {
    case "tool":
      return `t:${address.toolCallId}`;
    case "content":
      return `c:${address.hash}`;
    case "ephemeral":
      return `e:${address.at}`;
  }
}

/**
 * `tool-<name>` → `<name>`;动态工具 part 读 `toolName`;非工具 part → null。压缩各处共用的规范 tool-name 抽取
 * (**dynamic-aware**)。注:`tool/tool-compactor` 另有一个**故意 static-only** 的私有版本(dynamic 工具不预压),
 * 语义不同,别混用。
 */
export function toolNameOf(part: UIPart): string | null {
  if (!isToolUIPart(part)) return null;
  if (part.type === "dynamic-tool") return part.toolName;
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : null;
}

// ============================================================================
// SDK messages ↔ the flat compaction representation.
// ============================================================================

function hasReasoningSignature(part: UIPart): boolean {
  if (part.type !== "reasoning") return false;
  const metadata = (part as { providerMetadata?: Record<string, unknown> }).providerMetadata;
  const anthropic = metadata?.anthropic;
  return (
    anthropic !== null &&
    typeof anthropic === "object" &&
    typeof (anthropic as Record<string, unknown>).signature === "string"
  );
}

function localStepIndexes(parts: readonly UIPart[]): number[] {
  const indexes: number[] = [];
  let step = 0;
  let hasContent = false;
  for (const part of parts) {
    if (part.type === "step-start" && hasContent) {
      step++;
      hasContent = false;
    }
    indexes.push(step);
    if (part.type !== "step-start") hasContent = true;
  }
  return indexes;
}

function flattenToPartMessages(messages: readonly UIMessage[]): PartMessage[] {
  const out: PartMessage[] = [];
  let nextStepIdx = 0;
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "user" && msg.role !== "assistant") continue; // system / meta 从不进模型路径
    const role = msg.role;
    const localSteps = role === "assistant" ? localStepIndexes(msg.parts as UIPart[]) : [];
    const signedSteps = new Set(
      localSteps.filter((step, index) => hasReasoningSignature(msg.parts[index] as UIPart) && step >= 0),
    );
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      const tokens = estimateTokens(part);
      const address = deriveAddress(part, tokens, `${msgIdx}:${partIdx}`);
      const stepIdx = role === "assistant" ? nextStepIdx + localSteps[partIdx] : undefined;
      const undroppable = role === "assistant" && signedSteps.has(localSteps[partIdx]);
      out.push({
        address,
        role,
        tokens,
        part,
        ...(stepIdx !== undefined ? { stepIdx } : {}),
        ...(undroppable ? { undroppable: true } : {}),
      });
    }
    if (role === "assistant") nextStepIdx += (localSteps.at(-1) ?? -1) + 1;
  }
  return out;
}

/**
 * 把 loop 内 / preflight 转来的 `ModelMessage[]` 摊平成 `PartMessage[]`:先 `toUIMessages` 回 UIMessage(part 粒度),
 * 再 `flatten`。preflight 也先 `toModelMessages(ui)`(见 compact.ts)走这同一条路,故两处地址完全一致。
 * 逆操作是 `toModelMessages`。
 */
export function toPartMessages(messages: readonly ModelMessage[]): PartMessage[] {
  return flattenToPartMessages(toUIMessages([...messages]));
}

/** Groups adjacent parts by role before converting back to model messages. */
function groupPartsIntoUIMessages(parts: readonly PartMessage[]): UIMessage[] {
  const out: UIMessage[] = [];
  let curRole: PartMessage["role"] | null = null;
  let curParts: UIPart[] = [];
  const flush = (): void => {
    if (curParts.length > 0 && curRole !== null) {
      out.push({ id: generateId(), role: curRole, parts: curParts } as unknown as UIMessage);
    }
  };
  for (const pm of parts) {
    if (curRole !== pm.role) {
      flush();
      curRole = pm.role;
      curParts = [];
    }
    curParts.push(pm.part);
  }
  flush();
  return out;
}

/** 把 PartMessage[] 投影回 ModelMessage[] 供模型调用(regroup → SDK 转换)。 */
export function toModelMessages(parts: readonly PartMessage[]): Promise<ModelMessage[]> {
  return uiMessagesToModelMessages(groupPartsIntoUIMessages(parts));
}
