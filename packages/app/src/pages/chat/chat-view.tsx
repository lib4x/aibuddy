import { useMemo } from "react";

import type { ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { usePersistedLayout } from "@/hooks/use-persisted-layout";
import { useToolPanelEntries } from "@/hooks/use-tool-panel-entries";
import { useActiveToolCallId } from "@/stores/tool-store";

import { useChatContext } from "./chat-context";
import { ChannelDetailPanel } from "./components/channel-detail-panel";
import { ChatDetailPanel } from "./components/chat-detail-panel";
import { ChatToolPanel } from "./components/chat-tool-panel";
import { MessageHeader } from "./components/message-header";
import { MessageInput } from "./components/message-input";
import { MessageList } from "./components/message-list";

export function ChatView() {
  const { conversation, messages } = useChatContext();
  const isChannel = conversation?.type === "channel";
  // Right-side slot rules:
  //   - tool active in THIS conversation → ChatToolPanel (collaborative,
  //     side-by-side with chat so users can watch member streams)
  //   - direct chat → ChatDetailPanel (agent profile)
  //   - channel → ChannelDetailPanel is a Dialog (modal), NOT in this slot.
  //     Rendered always so it can open from anywhere; gated by showProfile.
  const activeToolCallId = useActiveToolCallId();
  const { defaultLayout, onLayoutChanged } = usePersistedLayout("chat-workspace-layout");

  // activeToolCallId is GLOBAL (tool-store) so it survives navigation. Without
  // a belongs-to check, opening a tool here then navigating to /task would
  // show an empty workspace there (the ID won't match any task tool). Same
  // bug in reverse. Look up the active id in THIS conversation's tool index
  // and only treat as "ours" if it actually exists here.
  const zapvolMessages = useMemo<ZapvolMessage[]>(
    () =>
      messages.map((m) => ({
        id: m.id,
        role: m.senderType === "agent" ? "assistant" : "user",
        parts: (m.parts ?? []) as ZapvolMessagePart[],
        metadata: m.metadata ?? undefined,
      })) as ZapvolMessage[],
    [messages],
  );
  const { toolIndexById } = useToolPanelEntries(zapvolMessages);
  const isOwnedHere = activeToolCallId !== null && toolIndexById.has(activeToolCallId);

  // Conversation column extracted so both layout branches share the same JSX.
  const chatLeft = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <MessageHeader />
      <MessageList footer={<MessageInput />} />
    </div>
  );

  return (
    // ResizablePanelGroup is rendered UNCONDITIONALLY so the conversation
    // panel stays at the same tree position whether the workspace is open
    // or not. Toggling the workspace was previously causing the conversation
    // subtree to remount (parent went from <div> → <ResizablePanel>), which
    // re-fired MessageList's mount-time scroll-to-bottom and visibly jumped
    // the chat. Now only the handle + workspace panel mount/unmount on flip.
    //
    // ChatDetailPanel (agent profile) is a separate non-resizable sidebar
    // shown when no tool is active — sits OUTSIDE the panel group so its
    // mount/unmount doesn't affect conversation scroll either.
    <div className="flex min-w-0 flex-1 flex-row overflow-hidden">
      <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
        {/* v4 quirk: numeric size values are PIXELS. Use "%" suffix strings
            for percentages (so "55" → 55% not 55px). */}
        <ResizablePanel id="conversation" defaultSize={isOwnedHere ? "55%" : "100%"} minSize="30%">
          {chatLeft}
        </ResizablePanel>
        {isOwnedHere && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="workspace" defaultSize="45%" minSize="25%" maxSize="70%">
              <ChatToolPanel />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
      {!isOwnedHere && !isChannel && <ChatDetailPanel />}
      {/* Modal — visibility controlled internally via showProfile. Renders
          for channels only; non-channels skip this entire subtree. */}
      {isChannel && <ChannelDetailPanel />}
    </div>
  );
}
