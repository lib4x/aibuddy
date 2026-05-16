"use client";

import { useMemo } from "react";
import { Icon } from "@iconify/react";

import { extractToolName } from "@zapvol/common";
import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { useChatContext } from "../chat-context";

/**
 * Chat tool detail panel.
 *
 * Two-strip layout:
 *   ┌─ Slim chrome row (border-b, h-8) — just the close button ─┐
 *   │ Panel content (TeamCreateComponent's own ToolBarHeader +   │
 *   │ tabs + feed render here, no overlap with the close button) │
 *   └────────────────────────────────────────────────────────────┘
 *
 * The slim chrome row exists so the close button has its own row instead of
 * floating absolutely on top of the panel's own header — which caused the X
 * to overlap status badges / member tabs depending on the tool's chrome.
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
        {/* Chrome row — owns the close button. Height = main MessageHeader
            (h-14 = 56px) minus the panel's outer py-2 top padding (8px) →
            h-12 (48px). Aligning the chrome's bottom border with the
            MessageHeader's bottom gives the whole chat view a single
            horizontal divider at one consistent y-axis. */}
        <div className="text-muted-foreground/80 flex h-12 shrink-0 items-center justify-end border-b px-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setActiveToolCallId(null)}
            className="hover:text-foreground h-7 w-7"
          >
            <Icon icon="mdi:close" className="size-4" />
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
