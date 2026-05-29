import { useMemo } from "react";
import { isToolUIPart } from "ai";

import { extractToolName } from "@zapvol/common";
import type { ToolEntry, ZapvolMessage, ZapvolToolPart } from "@zapvol/common";

import { clientToolConfigs } from "@/tools/client-tool-configs";

/**
 * Transport-neutral panel ToolEntry extraction — shared by task (WS) and chat (SSE).
 *
 * Walks assistant messages, collects every tool part whose `clientToolConfigs[name]`
 * declares `expand: "panel"`, and returns both an ordered list and an O(1) id→index
 * lookup map (used by the workspace prev/next nav).
 *
 * `useMemo` keyed on a stable structure snapshot (parts.length + last tool's
 * id/state) so streaming-token churn doesn't re-extract.
 */

type ToolPartWithState = ZapvolToolPart & { state?: string };

interface ToolPanelEntriesResult {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
}

function buildStructureKey(messages: ZapvolMessage[]): string {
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

  let partsLength = 0;
  let lastToolCallId = "";
  let lastToolState = "";

  if (lastAssistantMsg) {
    const parts = lastAssistantMsg.parts;
    partsLength = parts.length;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if (isToolUIPart(p)) {
        const tp = p as ToolPartWithState;
        lastToolCallId = tp.toolCallId;
        lastToolState = tp.state ?? "";
        break;
      }
    }
  }

  return `${messages.length}|${partsLength}|${lastToolCallId}|${lastToolState}`;
}

export function useToolPanelEntries(messages: ZapvolMessage[]): ToolPanelEntriesResult {
  const structureKey = buildStructureKey(messages);

  return useMemo(
    () => {
      const toolParts: ToolEntry[] = [];
      const toolIndexById = new Map<string, number>();

      for (const msg of messages) {
        if (msg.role !== "assistant") continue;
        for (const part of msg.parts) {
          if (!isToolUIPart(part)) continue;
          const toolName = extractToolName(part.type);
          const config = clientToolConfigs[toolName];
          if (config?.expand === "panel") {
            const idx = toolParts.length;
            toolParts.push({ part: part as ZapvolToolPart, mid: msg.id, index: idx });
            toolIndexById.set((part as ZapvolToolPart).toolCallId, idx);
          }
        }
      }

      return { toolParts, toolIndexById };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- structureKey covers messages structure
    [structureKey],
  );
}

/**
 * Resolve the live part during input-streaming — AI SDK keeps replacing the
 * part object reference for every chunk, so cached refs go stale. Walks back
 * from the latest assistant message and returns the current part by toolCallId.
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
