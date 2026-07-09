/**
 * PartMessage —— v3 压缩的规范化、内容寻址工作表示。
 *
 * 一段对话就是一个扁平有序的 `PartMessage[]`。每个元素是**一个**消息 part(一个文本块、一次 tool call+result、
 * 一个 reasoning 块、一个文件……),外面裹一层**内容寻址的 `PartAddress`**,使它无论源是 UIMessage(turn 起手、
 * 有 id)还是 ModelMessage(step 中途、id 被重铸)都能被同样定位。身份是这个 address —— 不是消息 id、不是数组下标。
 * 正是这份源无关性,让一个压缩操作能在每个 checkpoint 上跑(见 v3/DESIGN.md)。
 *
 * 寻址方案(`PartAddress.by`,**不是** part 的 `part.type`):
 *   - `tool`     —— tool call/result,按 SDK 稳定的 `toolCallId` 寻址。
 *   - `content`  —— 有分量的文本块,按规范化内容的 hash 寻址。
 *   - `position` —— 其余一切(短文本、reasoning、file、step-start),按位置寻址。**从不**作压缩目标:要么太小不值,
 *                  要么带 provider 耦合(reasoning 签名)、禁止对它单独寻址。
 *
 * 本文件也承载 SDK 消息形态 ↔ `PartMessage[]` 的双向转换(下半部分:reconstruct 入 / project 出)。
 *
 * **仅后端**(压缩是 `@zapvol/backend` 的事 —— server + desktop-main,皆 Node),故 `hashText` 用 `node:crypto`,放在
 * compaction 子系统内而非 `@zapvol/common`,因为前端 / bua 从不用它 —— 它过不了 common 的「所有人共享」检验,也绝不能
 * 把 `node:crypto` 拖进任何浏览器 bundle。
 */

import { createHash } from "node:crypto";
import {
  generateId,
  isToolUIPart,
  type DynamicToolUIPart,
  type ModelMessage,
  type ToolUIPart,
  type UIMessage,
} from "ai";

import { type AppUIMessage } from "@zapvol/common";

import { estimateTokens, toModelMessages } from "../utils/messages";
import { toUIMessages } from "../utils/model-to-ui";

/**
 * 一个消息 part,由 AI SDK 产出(text | tool | reasoning | file | step-start | …)。默认泛型下
 * `UIMessage["parts"][number]` 会漏掉 tool part,故把它们并回来。
 */
export type UIPart = UIMessage["parts"][number] | ToolUIPart | DynamicToolUIPart;

/**
 * 一个 part 的地址 —— **怎么定位**它,而非 part 的种类。`addressKey(address)` 是 map key。`by` 是**寻址方案**,
 * **不是** part 的性质(`part.type`):一个短文本 part 是 text part,但按 `by: "position"` 寻址,而非 `by: "content"`。
 *
 * 语义 —— v3 其余部分依赖的契约:
 *   - `tool`     —— **源无关 + 唯一**。`toolCallId` 是 SDK 稳定的、能挺过 ModelMessage 往返,故同一次 call 从任何源
 *                  都寻址到相同地址。
 *   - `content`  —— **源无关**但**非单射**。按规范化内容 hash 为键:同一内容总得同一地址(跨源不变式),且两个**不同**
 *                  但内容相同的 part 共用**一个**地址(有意为之 —— dedup)。故按 address 为键的 Map 必须预期 一 key → 多 part。
 *   - `position` —— 是地址,但**不是**稳定身份、**不**源无关。`at` 只是该 part 在**当前这次**重建里的位置;它跨源 /
 *                  跨重建会变。位置寻址的 part **从不**作压缩目标、**从不**跨源寻址 —— `at` 存在纯粹是为了在单趟内保持
 *                  addressKey 互异。**别**跨重建比较 `position` 地址。
 */
export type PartAddress =
  | { by: "tool"; toolCallId: string }
  | { by: "content"; hash: string }
  | { by: "position"; at: `${number}:${number}` };

/** 一个 part 加上它的寻址 / 作用域信封。`part` 是 SDK part,从不被重新解释。 */
export interface PartMessage {
  role: "user" | "assistant";
  /** 内容寻址的身份 —— 压缩据此跨源定位这个 part。 */
  address: PartAddress;
  /**
   * 所属轮的 assistant 消息 id;进行中的当前轮为 `null`(其 assistant id 直到轮结束才分配)。用于在整轮尺度上
   * summarize / 恢复(text/reasoning)、并桥到 `view_turn(assistantId)`。
   */
  turnId: string | null;
  /** 这个 part 的估算 token —— 预算 / 度量单位 + 下面的候选门槛。 */
  tokens: number;
  /** SDK part 本身。这里内容从不被重新解释,只重新组织 / 寻址。 */
  part: UIPart;
  /**
   * 当这个 part 与一个**带签名**的 reasoning 块共处同一 assistant 消息时为 true。
   * 这种 part 不可被 **DROP**(移除 tool_use / 改动该轮会弄孤 provider 要校验的思考签名);但仍可被 **SHRINK**(保形、结构不变)。
   * 在 reconstruct 打标, 那里消息边界 + 签名可见。
   */
  pinned?: boolean;
}

/**
 * 低于此 token 数的文本 part 按 `by: "position"` 而非 `by: "content"` 寻址。短串("ok"、"continue"、"yes")在 hash
 * 下会碰撞,且从不值得压缩,故不让它们进内容寻址,避免在我们从不碰的 part 上产生 hash 碰撞。
 */
export const ADDRESS_CANDIDATE_MIN_TOKENS = 300;

/**
 * 为内容 hash 规范化文本 —— 幂等(`f(f(x)) === f(x)`)。抹平 UIMessage↔ModelMessage 往返带来的空白抖动,使同一逻辑
 * 文本从任一源都 hash 出相同值。刻意最小化(换行 + trim);结构差异(相邻文本合并)在 reconstruct 处理,不在这里。
 * 往返保真测试(v3 L1)是「这够不够」的裁判。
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
 *   - 其余一切            → `by: "position"`(`at`,如 `${msgIdx}:${partIdx}`)
 *
 * `tokens` 由调用方(后端 token 估算器)传入,使本函数保持纯。`at` 是位置寻址 part(短文本 / reasoning / file /
 * step-start)用的位置 key。
 */
export function deriveAddress(part: UIPart, tokens: number, at: `${number}:${number}`): PartAddress {
  // `isToolUIPart` 运行时同时覆盖 静态(`tool-*`)与 动态(`dynamic-tool`)part,两种变体都带 `toolCallId`。
  if (isToolUIPart(part)) return { by: "tool", toolCallId: part.toolCallId };
  if (part.type === "text" && tokens >= ADDRESS_CANDIDATE_MIN_TOKENS) {
    return { by: "content", hash: hashText(part.text) };
  }
  return { by: "position", at };
}

/** 地址的稳定字符串 key —— 用作 replay / store map 的 key。对整个 union 全覆盖。 */
export function addressKey(address: PartAddress): string {
  switch (address.by) {
    case "tool":
      return `t:${address.toolCallId}`;
    case "content":
      return `c:${address.hash}`;
    case "position":
      return `p:${address.at}`;
  }
}

// ============================================================================
// SDK 消息形态 ↔ PartMessage[] 的双向转换
//
//   ModelMessage[] / AppUIMessage[]  ──toPartMessages──▶  PartMessage[]  ──projectToModelMessages──▶  ModelMessage[]
//
// `toPartMessages` 把消息源摊平成每 part 一个 `PartMessage`,各自打上内容寻址的 `PartAddress`,使同一逻辑内容无论来自
// ModelMessage(step)还是 UIMessage(preflight)都寻址到相同地址;两种源的唯一差异(能否还原 turnId)见
// `PartMessageSource`。`projectToModelMessages` 是逆操作:把连续的同 (role, turnId) parts 重新归组成消息,交给 SDK 投影。
//
// 往返不变式(测试守护):`projectToModelMessages(toPartMessages({ kind: "model", messages: m }))` 保持 m 的 provider
// 结构 —— role 块、tool-call / result 配对、reasoning 签名、顺序。
// ============================================================================

/** 摊平器所需的最小消息形状(UIMessage 与 AppUIMessage 都满足)。 */
interface FlattenableMessage {
  role: string;
  parts: readonly UIPart[];
}

/** 消息携带**带签名**的 reasoning 块(providerMetadata = 思考签名)时为 true。 */
function hasSignedReasoning(msg: FlattenableMessage): boolean {
  return msg.parts.some(
    (p) => p.type === "reasoning" && Boolean((p as { providerMetadata?: unknown }).providerMetadata),
  );
}

/** 摊平消息 → PartMessage[],给每个 part 打上 address + turnId + tokens。 */
function flatten(messages: readonly FlattenableMessage[], turnIdAt: (msgIdx: number) => string | null): PartMessage[] {
  const out: PartMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "user" && msg.role !== "assistant") continue; // system / meta 从不进模型路径
    const role = msg.role;
    const turnId = turnIdAt(msgIdx);
    // 带签名 reasoning 的 assistant 消息是 pinned:丢它任一 part 都会改动该轮、弄孤 provider 要校验的
    // 思考签名。标记为不可 drop。
    const pinned = role === "assistant" && hasSignedReasoning(msg);
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      const tokens = estimateTokens(part);
      const address = deriveAddress(part, tokens, `${msgIdx}:${partIdx}`);
      out.push({ address, role, turnId, tokens, part, ...(pinned ? { pinned: true } : {}) });
    }
  }
  return out;
}

/**
 * 每条消息所属轮的 assistant id。assistant → 自身 id;user → 下一条 assistant 的 id(它的回答);
 * 进行中的尾部 user → null。一次反向扫描。
 */
function deriveTurnIds(messages: readonly { id: string; role: string }[]): (string | null)[] {
  const turnIds: (string | null)[] = new Array(messages.length).fill(null);
  let pendingAssistantId: string | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      pendingAssistantId = messages[i].id;
      turnIds[i] = messages[i].id;
    } else if (messages[i].role === "user") {
      turnIds[i] = pendingAssistantId; // 该 user 之后最近的 assistant(反向扫描已经过它)
    }
  }
  return turnIds;
}

/**
 * 转换成 `PartMessage[]` 的两种消息源 —— 差异只在 turnId 能否还原:
 *   - `ui`    —— preflight:持久化的 `AppUIMessage[]`,带真实消息 id → 每个 part 能拿到所属轮的 assistant id
 *                (真实 turnId),据此接 whole-turn summarize + `view_turn`。
 *   - `model` —— step:SDK 循环内的 `ModelMessage[]`,id 已被 `toUIMessages` 重铸 → 无真实轮 id,turnId 一律 null;
 *                step 只在内容句柄(工具 swap / drop)上操作,whole-turn summarize 交给 preflight。
 */
export type PartMessageSource =
  | { kind: "ui"; messages: AppUIMessage[] }
  | { kind: "model"; messages: ModelMessage[] };

/**
 * 把消息源摊平成 `PartMessage[]`。两种源见 `PartMessageSource`:`ui` 派生真实 turnId,`model` 一律 null;
 * 两者共用同一套 `flatten`。逆操作是 `projectToModelMessages`。
 */
export function toPartMessages(source: PartMessageSource): PartMessage[] {
  if (source.kind === "ui") {
    const turnIds = deriveTurnIds(source.messages as unknown as { id: string; role: string }[]);
    return flatten(source.messages as unknown as FlattenableMessage[], (i) => turnIds[i]);
  }
  const ui = toUIMessages(source.messages);
  return flatten(ui as unknown as FlattenableMessage[], () => null);
}

/** 把连续的同 (role, turnId) parts 重新归组回 UIMessages(id 重新生成 —— id 是噪音)。 */
function regroup(parts: PartMessage[]): UIMessage[] {
  const out: UIMessage[] = [];
  let curRole: string | null = null;
  let curTurn: string | null | undefined = undefined;
  let curParts: UIPart[] = [];
  const flush = (): void => {
    if (curParts.length > 0 && curRole !== null) {
      out.push({ id: generateId(), role: curRole, parts: curParts } as unknown as UIMessage);
    }
  };
  for (const pm of parts) {
    if (curRole !== pm.role || curTurn !== pm.turnId) {
      flush();
      curRole = pm.role;
      curTurn = pm.turnId;
      curParts = [];
    }
    curParts.push(pm.part);
  }
  flush();
  return out;
}

/** 把 PartMessage[] 投影回 ModelMessage[] 供模型调用(regroup → SDK 转换)。 */
export function project(parts: PartMessage[]): Promise<ModelMessage[]> {
  return toModelMessages(regroup(parts));
}
