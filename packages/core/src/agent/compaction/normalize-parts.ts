/**
 * 【编排 orchestration】parts 归一化 pass —— 对每个注册了 `normalize` 钩子的工具 part,用工具自己声明的规范形态改写它。
 *
 * **通用机制,不含任何工具专属逻辑**:遍历 parts,凡带 `normalize` 钩子且已有 output 的工具 part,交给该钩子改写;
 * 钩子返回 null / 未答则原样保留。"哪些工具要归一化"完全由工具是否注册 `normalize` 决定——本 pass 对此一视同仁。
 *
 * 当前唯一实例是 HITL(`ask_user_question` / `confirm`):一次答完的澄清/确认语义上是**用户提供的决定**,不是工具操作,
 * 故它们的钩子把自己改写成 **role=user** 文本——role 正确(模型把 user 消息当权威约束)、无 tool 残渣、且**无恢复损失**
 * (问题脚手架 options/defaults 答完即死,决定已完整落在文本里,不像 skill/file 有重取价值)。将来任何工具都可注册 `normalize`
 * 复用本 pass(改写成别的规范形态),无需动这里——所以文件名叫 normalize-parts 而非 hitl。
 *
 * 这一步**无条件**跑(不看预算),在 reconstruct 之后、replay/reduce 之前:带钩子的工具 part 在此被换成规范文本,
 * 下游只见到一个 ephemeral 寻址的文本 part(不再是可削的 tool part)。渲染逻辑归工具自己的 `normalize` 钩子(它懂自己的
 * schema);本 pass 只做结构替换。未答的交互(output 缺失,如当前轮尚在等待)保持 tool part 原样。
 */

import { isToolUIPart } from "ai";

import { toolRegistry, type ToolNormalizeFn } from "../tools";
import { deriveAddress, toolNameOf, type PartMessage, type UIPart } from "./part-message";
import { estimateTokens } from "./utils/messages";

/**
 * 对带 `normalize` 钩子的工具 part 应用其钩子、改写成规范文本 part。无钩子 / 未答的 part 原样返回。
 *
 * `normalizers` 是进程级不变量(哪些工具带 `normalize` 钩子),故**默认自取** `toolRegistry.getNormalizers()` ——
 * 它不是 per-turn 数据,不进 `CompactContext`;作为本 pass 自持的在题依赖。测试传自定义 map 覆盖;空 map → 整体 no-op。
 */
export function normalizeParts(
  parts: PartMessage[],
  normalizers: Record<string, ToolNormalizeFn> = toolRegistry.getNormalizers(),
): PartMessage[] {
  if (Object.keys(normalizers).length === 0) return parts;

  return parts.map((pm, i) => {
    if (pm.address.by !== "tool" || !isToolUIPart(pm.part)) return pm;
    // undroppable = 与**带签名 reasoning** 共处同一 assistant 轮(见 flatten)。把这种 tool_use 归一化掉,会让思考签名
    // 块变成 reasoning-only 的 assistant 消息、被 provider 拒(正是 undroppable 要防的孤儿)。留作 tool part,不归一化。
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

    // 归一化后它就是一个普通 text part —— 按与其它重建 part 相同的方案寻址(`deriveAddress`):
    // 答复长(≥MIN)→ content(hash,可去重 / 可当 summary 锚),短 → ephemeral。不再硬编码地址。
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
