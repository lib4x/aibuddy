/**
 * 【表示 representation】PartMessage —— 压缩的规范化、内容寻址工作表示。
 *
 * 一段对话就是一个扁平有序的 `PartMessage[]`。每个元素是**一个**消息 part(一个文本块、一次 tool call+result、一个 reasoning 块、一个文件……),
 * 外面裹一层**内容寻址的 `PartAddress`**,使它无论源是 UIMessage(turn 起手、有 id)
 * 还是 ModelMessage(step 中途、id 被重铸)都能被同样定位。身份是这个 address —— 不是消息 id、不是数组下标。
 *
 * 寻址方案(`PartAddress.by`,**不是** part 的 `part.type`):
 *   - `tool`     —— tool call/result,按 SDK 稳定的 `toolCallId` 寻址。
 *   - `content`  —— 有分量的文本块,按规范化内容的 hash 寻址。
 *   - `ephemeral` —— 其余一切(短文本、reasoning、file、step-start),按当次位置寻址(地址易逝)。**从不**作压缩目标:
 *                  要么太小不值,要么带 provider 耦合(reasoning 签名)、禁止对它单独寻址。
 *
 * 本文件也承载 SDK 消息形态 ↔ `PartMessage[]` 的双向转换(下半部分:reconstruct 入 / project 出)。
 *
 * **仅后端**(压缩是 `@aibuddy/backend` 的事 —— server + desktop-main,皆 Node),故 `hashText` 用 `node:crypto`,放在
 * compaction 子系统内而非 `@aibuddy/common`,因为前端 / bua 从不用它 —— 它过不了 common 的「所有人共享」检验,也绝不能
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

import { estimateTokens, toModelMessages } from "./utils/messages";
import { toUIMessages } from "./utils/model-to-ui";

/**
 * 一个消息 part,由 AI SDK 产出(text | tool | reasoning | file | step-start | …)。默认泛型下
 * `UIMessage["parts"][number]` 会漏掉 tool part,故把它们并回来。
 */
export type UIPart = UIMessage["parts"][number] | ToolUIPart | DynamicToolUIPart;

/**
 * 一个 part 的地址 —— **怎么定位**它,而非 part 的种类。`addressKey(address)` 是 map key。`by` 是**寻址方案**,
 * **不是** part 的性质(`part.type`):一个短文本 part 是 text part,但按 `by: "ephemeral"` 寻址,而非 `by: "content"`。
 *
 * 语义 —— 压缩其余部分依赖的契约:
 *   - `tool`     —— **源无关 + 唯一**。`toolCallId` 是 SDK 稳定的、能挺过 ModelMessage 往返,
 *                  故同一次 call 从任何源都寻址到相同地址。
 *   - `content`  —— **源无关**但**非单射**。按规范化内容 hash 为键:同一内容总得同一地址(跨源不变式),且两个**不同**
 *                  但内容相同的 part 共用**一个**地址(有意为之 —— dedup)。故按 address 为键的 Map 必须预期 一 key → 多 part。
 *   - `ephemeral` —— 是地址,但**不是**稳定身份、**不**源无关(故名"易逝")。`at` 只是该 part 在**当前这次**重建里的
 *                  位置,跨源 / 跨重建会变。易逝寻址的 part **从不**作压缩目标、**从不**跨源寻址、**从不**当 summary 锚;
 *                  `at` 存在纯粹是为了在单趟内保持 addressKey 互异。**别**把持久状态 key 在它上面、**别**跨重建比较它。
 */
export type PartAddress =
  | { by: "tool"; toolCallId: string }
  | { by: "content"; hash: string }
  | { by: "ephemeral"; at: `${number}:${number}` };

/** 一个 part 加上它的寻址 / 作用域信封。`part` 是 SDK part,从不被重新解释。 */
export interface PartMessage {
  role: "user" | "assistant";
  /** 内容寻址的身份 —— 压缩据此跨源定位这个 part。 */
  address: PartAddress;
  /** 这个 part 的估算 token —— 预算 / 度量单位 + 下面的候选门槛。 */
  tokens: number;
  /** SDK part 本身。这里内容从不被重新解释,只重新组织 / 寻址。 */
  part: UIPart;
  /**
   * 源消息在本次扁平化里的下标 —— **step 定位用**。
   * 一条 assistant 消息 ≈ agent loop 的一步(一次模型生成 + 其工具结果,在 UIMessage 里合并进同一条 assistant 消息)。
   * 故"最近 N 步"= 尾部 N 条 assistant 消息,靠此字段划界。
   * 位置性(非稳定身份),只在**单趟 reduce 内**用来判"谁在裸窗";经 `replay` 的 `...pm` 展开保留。
   * 合成 part(summary 头)不带,视为"非真实消息 / 老内容"。
   */
  msgIdx?: number;
  /**
   * 当这个 part 与一个**带签名**的 reasoning 块共处同一 assistant 消息时为 true。
   * 名副其实:这种 part **不可被 DROP / 结构性移除**(drop 换指针、normalize 换 user 文本都会移除它、弄孤 provider要校验的思考签名);
   * 但**仍可被 SHRINK**(保形、原地变小,结构不变)。故命名只否定 "drop",不否定 "touch"。
   * 在 reconstruct 打标,那里消息边界 + 签名可见。
   */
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
 * 往返保真测试(roundtrip-fidelity)是「这够不够」的裁判。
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
  if (part.type === "dynamic-tool") {
    const n = (part as { toolName?: unknown }).toolName;
    return typeof n === "string" ? n : null;
  }
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : null;
}

// ============================================================================
// SDK 消息形态 ↔ PartMessage[] 的双向转换
//
//   ModelMessage[]  ──toPartMessages──▶  PartMessage[]  ──projectToModelMessages──▶  ModelMessage[]
//
// `toPartMessages` 把 `ModelMessage[]` 摊平成每 part 一个 `PartMessage`,各自打上内容寻址的 `PartAddress`。preflight 与
// step **同源**:preflight 先 `toModelMessages(ui)` 转成 ModelMessage 再进来(见 compact.ts),step 本就是 ModelMessage,
// 故两处同一逻辑内容寻址到相同地址。`projectToModelMessages` 是逆操作:把连续的同 role parts 重新归组成消息。
//
// 往返不变式(测试守护):`projectToModelMessages(toPartMessages(m))` 保持 m 的 provider 结构 —— role 块、
// tool-call / result 配对、reasoning 签名、顺序。
// ============================================================================

/** 消息携带**带签名**的 reasoning 块(providerMetadata = 思考签名)时为 true。 */
function hasSignedReasoning(msg: UIMessage): boolean {
  return msg.parts.some(
    (p) => p.type === "reasoning" && Boolean((p as { providerMetadata?: unknown }).providerMetadata),
  );
}

/** 摊平消息 → PartMessage[],给每个 part 打上 address + tokens。 */
function flatten(messages: readonly UIMessage[]): PartMessage[] {
  const out: PartMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "user" && msg.role !== "assistant") continue; // system / meta 从不进模型路径
    const role = msg.role;
    // 带签名 reasoning 的 assistant 消息:丢它任一 part 都会改动该轮、弄孤 provider 要校验的思考签名。标记为不可 drop。
    const undroppable = role === "assistant" && hasSignedReasoning(msg);
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      const tokens = estimateTokens(part);
      const address = deriveAddress(part, tokens, `${msgIdx}:${partIdx}`);
      out.push({ address, role, tokens, part, msgIdx, ...(undroppable ? { undroppable: true } : {}) });
    }
  }
  return out;
}

/**
 * 把 loop 内 / preflight 转来的 `ModelMessage[]` 摊平成 `PartMessage[]`:先 `toUIMessages` 回 UIMessage(part 粒度),
 * 再 `flatten`。preflight 也先 `toModelMessages(ui)`(见 compact.ts)走这同一条路,故两处地址完全一致。
 * 逆操作是 `projectToModelMessages`。
 */
export function toPartMessages(messages: ModelMessage[]): PartMessage[] {
  return flatten(toUIMessages(messages));
}

/** 把连续的同 role parts 重新归组回 UIMessages(id 重新生成 —— id 是噪音)。 */
function regroup(parts: PartMessage[]): UIMessage[] {
  const out: UIMessage[] = [];
  let curRole: string | null = null;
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
export function project(parts: PartMessage[]): Promise<ModelMessage[]> {
  return toModelMessages(regroup(parts));
}
