"use client";

import { useMemo } from "react";
import { X } from "lucide-react";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { useChatContext } from "../chat-context";

/**
 * Right-side panel for tools with `expand: "panel"`. A slim chrome row owns
 * the close button so the tool's own ToolBarHeader (team name, status badge,
 * etc.) never has to compete for the top-right corner.
 */
export function ChatToolPanel() {
  const activeToolCallId = useActiveToolCallId();
  const { setActiveToolCallId } = useToolActions();
  const { messages } = useChatContext();

  // Locate the part across all chat messages — could be in history or live.
  const toolPart = useMemo(() => {
    if (!activeToolCallId) return null;
    for (const msg of messages) {
      if (msg.senderType !== "agent") continue;
      const parts = (msg.parts ?? []) as ZapvolMessagePart[];
      for (const p of parts) {
        if ((p as { toolCallId?: string }).toolCallId === activeToolCallId) {
          return p;
        }
      }
    }
    return null;
  }, [activeToolCallId, messages]);

  if (!activeToolCallId || !toolPart) return null;

  const toolType = (toolPart as { type?: string }).type;
  const toolName = toolType ? extractToolName(toolType) : null;
  const toolConfig = toolName ? clientToolConfigs[toolName] : undefined;
  const PanelComponent = toolConfig?.panelComponent;

  return (
    <div className="animate-in slide-in-from-right-10 flex w-[32rem] shrink-0 flex-col py-2 pr-2 pl-1 duration-300 2xl:w-[36rem]">
      <div className="card flex h-full flex-col overflow-hidden rounded-xl">
        {/* h-12 = MessageHeader h-14 − panel py-2; aligns the chrome bottom
            border with MessageHeader's bottom for a single horizontal divider. */}
        <div className="text-muted-foreground/80 flex h-12 shrink-0 items-center justify-end border-b px-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setActiveToolCallId(null)}
            className="hover:text-foreground h-7 w-7"
          >
            <X className="size-4" />
          </Button>
        </div>
        <ToolViewProvider displayMode="panel">
          {PanelComponent ? (
            <PanelComponent part={toolPart as ToolComponentProps["part"]} />
          ) : (
            <pre className="text-muted-foreground overflow-auto p-4 text-xs whitespace-pre-wrap">
              {JSON.stringify(toolPart, null, 2)}
            </pre>
          )}
        </ToolViewProvider>
      </div>
    </div>
  );
}
