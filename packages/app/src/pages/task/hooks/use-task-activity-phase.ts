import { useMemo } from "react";
import { isDataUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart, type ChatStatus } from "ai";

import { extractToolName, type ZapvolMessage, type ZapvolMessagePart, type ZapvolToolPart } from "@zapvol/common";

import { clientToolConfigs } from "@/tools/client-tool-configs";

/**
 * 任务活动相位 —— 单一信号源,驱动消息区与 TaskInput 协同切换。
 *
 * - `idle`               非运行中(ready / error)
 * - `thinking-pre`       已提交,但 assistant 气泡尚未出现可见内容(首轮空白 / agent 准备阶段)
 * - `thinking-between`   流式中,最后一个 part 是已落地的工具调用,等待下一段 token
 * - `streaming-content`  流式中,正在产出 text/reasoning/工具输入,或 HITL 等待用户响应
 */
export type TaskActivityPhase = "idle" | "thinking-pre" | "thinking-between" | "streaming-content";

/** 带 state 字段的宽松类型 —— AI SDK ToolUIPart state */
type ToolPartWithState = ZapvolToolPart & { state?: string };

/**
 * 判断 part 是否「视觉上有内容可看」。
 * - text/reasoning:有非空文本才算 —— 空字符串(常见于 step 边界)不算
 * - tool:任何状态都算有内容(工具卡本身就是视觉信号)
 * - file:算有内容(附件/图片)
 * - step-start / data-*:**不算** —— 前者是 AI SDK 在每个 step 起始 push 的边界标记
 *   (会在第一个 token 到来前就被 push 进 assistant.parts),后者是自定义元数据流
 *   (agentState / title-updated 等),两者 MessagePart 渲染时都被忽略,phase 判定也应忽略
 */
export function isVisiblePart(part: ZapvolMessagePart): boolean {
  if (isTextUIPart(part) || isReasoningUIPart(part)) {
    const text = (part as { text?: string }).text;
    return !!text && text.trim().length > 0;
  }
  if (part.type === "step-start") return false;
  if (isDataUIPart(part)) return false;
  return true;
}

/**
 * 从最后一条 assistant 消息构建 O(1) 快照,作为 useMemo 的缓存 key。
 * 与 use-task-messages 同款思路:流式 token 追加只改 last text 的内容,
 * 但不影响 phase 判定(text 由 0 字到非 0 字时 visibleCount 才变),
 * 因此 key 不必包含 text 长度,只看「最后一个非空 part 的 type+state」即可。
 */
function buildPhaseKey(messages: ZapvolMessage[], status: ChatStatus): string {
  const len = messages.length;
  const last = messages[len - 1];
  if (!last || last.role !== "assistant") {
    return `${status}|${len}|none`;
  }

  const parts = last.parts as ZapvolMessagePart[];
  let lastVisibleType = "";
  let lastVisibleState = "";
  let visibleCount = 0;
  let lastVisibleToolName = "";

  for (const part of parts) {
    if (!isVisiblePart(part)) continue;
    visibleCount++;
    lastVisibleType = part.type;
    if (isToolUIPart(part)) {
      const tp = part as ToolPartWithState;
      lastVisibleState = tp.state ?? "";
      lastVisibleToolName = extractToolName(tp.type);
    } else {
      lastVisibleState = "";
      lastVisibleToolName = "";
    }
  }

  return `${status}|${len}|${visibleCount}|${lastVisibleType}|${lastVisibleState}|${lastVisibleToolName}`;
}

function computePhase(messages: ZapvolMessage[], status: ChatStatus): TaskActivityPhase {
  if (status === "ready" || status === "error") return "idle";

  const last = messages[messages.length - 1];

  // 还没 assistant 消息(刚 submitted、或 user 消息独占)→ 思考前置态
  if (!last || last.role !== "assistant") return "thinking-pre";

  const parts = last.parts as ZapvolMessagePart[];

  // 找最后一个可见 part(跳过空 text/reasoning)
  let tail: ZapvolMessagePart | null = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (isVisiblePart(parts[i])) {
      tail = parts[i];
      break;
    }
  }

  // 没有任何可见 part → 仍在思考前置态(框架已生成 assistant 容器但尚未填充)
  if (!tail) return "thinking-pre";

  // 工具 part:按 state 细分
  if (isToolUIPart(tail)) {
    const tool = tail as ToolPartWithState;
    const state = tool.state ?? "";

    // input-streaming:工具参数正在流式产出 → 仍属「正在出内容」
    if (state === "input-streaming") return "streaming-content";

    // input-available:HITL 等待用户响应 → 主信号让 HITL 面板接管,不显示思考指示
    if (state === "input-available") {
      const toolName = extractToolName(tool.type);
      if (clientToolConfigs[toolName]?.awaitsUser) return "streaming-content";
      // 非 HITL 工具到 input-available 表示输入已齐全、等服务端执行 → 思考态
      return "thinking-between";
    }

    // output-available / output-error:工具已落地,等下一轮 token → 思考间隔态
    if (state === "output-available" || state === "output-error") return "thinking-between";

    return "streaming-content";
  }

  // text / reasoning / file:正在产出内容
  return "streaming-content";
}

/**
 * 派生当前任务的活动相位。
 *
 * 性能策略:phaseKey 仅捕获影响 phase 的结构性维度(消息数、最后可见 part 的 type/state),
 * 流式 token 追加(text 长度变化)不会触发重算 —— useMemo 命中缓存。
 */
export function useTaskActivityPhase(messages: ZapvolMessage[], status: ChatStatus): TaskActivityPhase {
  const phaseKey = buildPhaseKey(messages, status);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- phaseKey 已覆盖结构性变化
  return useMemo(() => computePhase(messages, status), [phaseKey]);
}
