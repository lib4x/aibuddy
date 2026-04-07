import { useMemo } from "react";
import { isToolUIPart } from "ai";

import { extractToolName } from "@zapvol/common";
import type { ToolEntry, ZapvolMessage, ZapvolToolPart } from "@zapvol/common";

import { clientToolConfigs } from "@/tools/client-tool-configs";

export type { ToolEntry };

interface TaskMessagesResult {
  panelToolParts: ToolEntry[];
  panelIndexById: Map<string, number>;
  modalToolParts: ToolEntry[];
  modalIndexById: Map<string, number>;
  /**
   * 最后一条 assistant 消息中处于 input-available 状���的 hitl 工具 part，
   * 用于在输入框上方渲染审批面板。
   */
  hitlToolPart: ZapvolToolPart | null;
}

// ─── 内部辅助类型 ─────────────────────────────────────────────

/** 带 state 字段的宽松类型 */
type ToolPartWithState = ZapvolToolPart & { state?: string };

// ─── 纯函数工具 ───────────────────────────────────────────────

/**
 * 从单条 assistant 消息的 parts 中提取 panel/modal 工具条目。
 */
function extractToolEntries(
  message: ZapvolMessage,
  panelParts: ToolEntry[],
  modalParts: ToolEntry[],
  panelIndexById: Map<string, number>,
  modalIndexById: Map<string, number>,
): void {
  for (const part of message.parts) {
    if (!isToolUIPart(part)) continue;

    const toolName = extractToolName(part.type);
    const config = clientToolConfigs[toolName];

    if (config?.displayMode === "panel") {
      const idx = panelParts.length;
      panelParts.push({ part: part as ZapvolToolPart, mid: message.id, index: idx });
      panelIndexById.set((part as ZapvolToolPart).toolCallId, idx);
    } else if (config?.displayMode === "modal") {
      const idx = modalParts.length;
      modalParts.push({ part: part as ZapvolToolPart, mid: message.id, index: idx });
      modalIndexById.set((part as ZapvolToolPart).toolCallId, idx);
    }
  }
}

/**
 * 从消息中提取处于 input-available 状态的 hitl 工具 part。
 */
function extractHitlPart(message: ZapvolMessage): ZapvolToolPart | null {
  for (const part of message.parts) {
    if (!isToolUIPart(part)) continue;
    const toolName = extractToolName(part.type);
    const config = clientToolConfigs[toolName];
    if (config?.displayMode === "hitl" && (part as ToolPartWithState).state === "input-available") {
      return part as ZapvolToolPart;
    }
  }
  return null;
}

// ─── Snapshot key ────────────────────────────────────────────

/**
 * 从最后一条 assistant 消息的 parts 中提取 O(1) 快照，用于构建 useMemo 的缓存 key。
 *
 * 流式期间 AI SDK 每个 token 都替换 message 对象引用，但 parts 结构不变：
 * - parts.length 不变 + 最后 tool part id/state 不变 → 纯文本追加，key 不变
 * - parts.length 增加 → 新 part 出现，key 变化
 * - 最后 tool part 的 state 变化 → 工具状态转变，key 变化
 */
function buildStructureKey(messages: ZapvolMessage[], lastAssistantMsg: ZapvolMessage | null): string {
  let partsLength = 0;
  let lastToolCallId = "";
  let lastToolState = "";
  let hitlId = "";
  let hitlState = "";

  if (lastAssistantMsg) {
    const parts = lastAssistantMsg.parts;
    partsLength = parts.length;

    for (let i = parts.length - 1; i >= 0; i--) {
      if (isToolUIPart(parts[i])) {
        const p = parts[i] as ToolPartWithState;
        lastToolCallId = p.toolCallId;
        lastToolState = p.state ?? "";
        break;
      }
    }

    const hitl = extractHitlPart(lastAssistantMsg);
    if (hitl) {
      hitlId = hitl.toolCallId;
      hitlState = (hitl as ToolPartWithState).state ?? "";
    }
  }

  return `${messages.length}|${partsLength}|${lastToolCallId}|${lastToolState}|${hitlId}|${hitlState}`;
}

// ─── Hook ──────────────────────────────────────���──────────────

/**
 * 从所有消息中收集 panel/modal 工具 parts 及 hitl tool part。
 *
 * 通过 structureKey + useMemo 实现 O(1) 流式跳过。
 */
export function useTaskMessageParts(messages: ZapvolMessage[]): TaskMessagesResult {
  // O(1) 找最后一条 assistant 消息
  let lastAssistantMsg: ZapvolMessage | null = null;
  const last = messages[messages.length - 1];
  if (last?.role === "assistant") {
    lastAssistantMsg = last;
  } else {
    for (let i = messages.length - 2; i >= 0; i--) {
      if (messages[i].role === "assistant") {
        lastAssistantMsg = messages[i];
        break;
      }
    }
  }

  const structureKey = buildStructureKey(messages, lastAssistantMsg);

  return useMemo(
    () => {
      const panelParts: ToolEntry[] = [];
      const modalParts: ToolEntry[] = [];
      const panelIndexById = new Map<string, number>();
      const modalIndexById = new Map<string, number>();

      for (const msg of messages) {
        if (msg.role !== "assistant") continue;
        extractToolEntries(msg, panelParts, modalParts, panelIndexById, modalIndexById);
      }

      const hitlToolPart = lastAssistantMsg ? extractHitlPart(lastAssistantMsg) : null;

      return {
        panelToolParts: panelParts,
        panelIndexById,
        modalToolParts: modalParts,
        modalIndexById,
        hitlToolPart,
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- structureKey 已覆盖 messages 的结构变化
    [structureKey],
  );
}

// ─── 面板/弹窗流式 input 穿透 ─────────────────────────────────

/**
 * �� input-streaming 期间获取最新的 part 引用。
 */
export function resolveLivePart(
  cachedPart: ZapvolToolPart | undefined,
  messages: ZapvolMessage[],
): ZapvolToolPart | undefined {
  if (!cachedPart) return undefined;
  if ((cachedPart as ToolPartWithState).state !== "input-streaming") return cachedPart;

  const targetId = cachedPart.toolCallId;
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "assistant") continue;
    for (let j = msg.parts.length - 1; j >= 0; j--) {
      const p = msg.parts[j];
      if (isToolUIPart(p) && p.toolCallId === targetId) {
        return p as ZapvolToolPart;
      }
    }
    break;
  }
  return cachedPart;
}
