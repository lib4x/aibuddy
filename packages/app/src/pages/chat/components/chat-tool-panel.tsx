"use client";

import { useMemo } from "react";

import type { AppMessage, AppMessagePart } from "@aibuddy/common";

import { ToolWorkspace } from "@/components/message/tool-workspace";
import { useToolPanelEntries } from "@/hooks/use-tool-panel-entries";

import { useChatContext } from "../chat-context";

/**
 * Chat-side tool workspace — same shared `<ToolWorkspace>` as task. Only the
 * adapter from `ChatMessageItem` (senderType) to `AppMessage` (role) lives
 * here, because the workspace + its hooks operate on the unified shape.
 *
 * Chat's `addToolOutput` signature is `(messageId, toolCallId, output)` rather
 * than AI SDK's `({ tool, toolCallId, output })`, so panel tools that need to
 * call it are currently not wired through. Today's panel tools (team_create
 * etc.) are display-only, so this gap is intentional — wire it through when
 * the first HITL-in-panel-from-chat tool ships.
 */
export function ChatToolPanel() {
  const { messages } = useChatContext();

  const aibuddyMessages = useMemo(
    () =>
      messages.map((m) => ({
        id: m.id,
        role: m.senderType === "agent" ? "assistant" : "user",
        parts: (m.parts ?? []) as AppMessagePart[],
        metadata: m.metadata ?? undefined,
      })) as AppMessage[],
    [messages],
  );

  const { toolParts, toolIndexById } = useToolPanelEntries(aibuddyMessages);

  return <ToolWorkspace toolParts={toolParts} toolIndexById={toolIndexById} messages={aibuddyMessages} />;
}
