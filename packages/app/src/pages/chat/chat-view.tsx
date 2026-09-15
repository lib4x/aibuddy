import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { AppMessage, AppMessagePart } from "@aibuddy/common";

import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePersistedLayout } from "@/hooks/use-persisted-layout";
import { useToolPanelEntries } from "@/hooks/use-tool-panel-entries";
import { useActiveToolCallId, useDeliverablesPanel, useToolActions } from "@/stores/tool-store";
import { DeliverablesPanel } from "@/tools/components/deliverables-panel";

import { useChatContext } from "./chat-context";
import { ChannelDetailPanel } from "./components/channel-detail-panel";
import { ChatDetailPanel } from "./components/chat-detail-panel";
import { ChatToolPanel } from "./components/chat-tool-panel";
import { MessageHeader } from "./components/message-header";
import { MessageInput } from "./components/message-input";
import { MessageList } from "./components/message-list";

export function ChatView() {
  const { t } = useTranslation("task");
  const { conversation, conversationId, messages } = useChatContext();
  const isChannel = conversation?.type === "channel";
  // Right-side resizable slot is owned solely by ChatToolPanel (active tool in
  // THIS conversation — collaborative, side-by-side so users can watch member
  // streams). The detail surface (channel or direct) is a right-side overlay
  // that floats over this layout rather than consuming the slot, so it can
  // open even while a tool streams. Both are internally gated by showProfile.
  const activeToolCallId = useActiveToolCallId();
  const { defaultLayout, onLayoutChanged } = usePersistedLayout("chat-workspace-layout");

  // activeToolCallId is GLOBAL (tool-store) so it survives navigation. Without
  // a belongs-to check, opening a tool here then navigating to /task would
  // show an empty workspace there (the ID won't match any task tool). Same
  // bug in reverse. Look up the active id in THIS conversation's tool index
  // and only treat as "ours" if it actually exists here.
  const aibuddyMessages = useMemo<AppMessage[]>(
    () =>
      messages.map((m) => ({
        id: m.id,
        role: m.senderType === "agent" ? "assistant" : "user",
        parts: (m.parts ?? []) as AppMessagePart[],
        metadata: m.metadata ?? undefined,
      })) as AppMessage[],
    [messages],
  );
  const { toolIndexById } = useToolPanelEntries(aibuddyMessages);
  const isOwnedHere = activeToolCallId !== null && toolIndexById.has(activeToolCallId);

  // Deliverables panel (from a `complete` pill click) shares the single workspace
  // slot with the active-tool panel, deliverables-first — mirrors task-detail.
  // `openDeliverables` stores `taskId = conversationId` for chat, so gate on
  // THIS conversation (the store state is global + survives navigation).
  const deliverablesPanel = useDeliverablesPanel();
  const showDeliverables = deliverablesPanel?.taskId != null && deliverablesPanel.taskId === conversationId;
  const showWorkspace = showDeliverables || isOwnedHere;

  // Mobile: a ~45% side panel is unusable at phone width AND its height chain isn't
  // reliably bounded (the sticky panel header — the close "x" — gets pushed off the top
  // by long content). The workspace becomes a full-height bottom Drawer overlaid on the
  // full-width conversation instead — same content component + store contract as task-detail.
  const isMobile = useIsMobile();
  const { closeDeliverables, setActiveToolCallId } = useToolActions();
  const closeWorkspace = useCallback(() => {
    if (showDeliverables) closeDeliverables();
    else setActiveToolCallId(null);
  }, [showDeliverables, closeDeliverables, setActiveToolCallId]);

  const workspaceContent = showDeliverables ? <DeliverablesPanel /> : <ChatToolPanel />;

  // Conversation column extracted so both layout branches share the same JSX.
  const chatLeft = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <MessageHeader />
      <MessageList footer={<MessageInput />} />
    </div>
  );

  // Mobile: conversation is full-width; the workspace rides in as a bottom sheet.
  if (isMobile) {
    return (
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {chatLeft}
        <Drawer open={showWorkspace} onOpenChange={(open) => !open && closeWorkspace()}>
          {/* ~94svh so it reads as "covers the screen" but still shows the conversation
              peeking behind + leaves a tap-to-dismiss margin; grab handle is built-in.
              svh (small viewport) — NOT vh: the drawer is portaled to <body>, so a `vh`
              height resolves against the LARGE viewport (URL bar retracted). Bottom-anchored,
              its top then lands behind the mobile URL bar, clipping the panel header + close
              "x". svh always fits the visible area regardless of URL-bar state. Also override
              the primitive's default bottom max-h-[80vh] (same variant key so twMerge
              replaces it) or it would clamp the height back to 80vh. */}
          <DrawerContent className="h-[94svh] data-[vaul-drawer-direction=bottom]:max-h-[94svh]">
            <DrawerTitle className="sr-only">{t("workspace.deliverables.title")}</DrawerTitle>
            <div className="min-h-0 flex-1 overflow-hidden">{showWorkspace ? workspaceContent : null}</div>
          </DrawerContent>
        </Drawer>
        {isChannel ? <ChannelDetailPanel /> : <ChatDetailPanel />}
      </div>
    );
  }

  return (
    // ResizablePanelGroup is rendered UNCONDITIONALLY so the conversation
    // panel stays at the same tree position whether the workspace is open
    // or not. Toggling the workspace was previously causing the conversation
    // subtree to remount (parent went from <div> → <ResizablePanel>), which
    // re-fired MessageList's mount-time scroll-to-bottom and visibly jumped
    // the chat. Now only the handle + workspace panel mount/unmount on flip.
    //
    // `relative` so the detail overlay (channel or direct) can position itself
    // absolutely within this card — aligning to the same inset/rounded frame as
    // the conversation / tool panels instead of a viewport-fixed Sheet.
    <div className="relative flex min-w-0 flex-1 flex-row overflow-hidden">
      <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
        {/* v4 quirk: numeric size values are PIXELS. Use "%" suffix strings
            for percentages (so "55" → 55% not 55px). */}
        <ResizablePanel id="conversation" defaultSize={showWorkspace ? "55%" : "100%"} minSize="30%">
          {chatLeft}
        </ResizablePanel>
        {showWorkspace && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="workspace" defaultSize="45%" minSize="25%" maxSize="70%">
              {workspaceContent}
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
      {/* Right-side detail overlay, internally gated by showProfile. Floats
          over the layout (incl. an active tool panel) instead of taking the
          slot; closes on outside click. */}
      {isChannel ? <ChannelDetailPanel /> : <ChatDetailPanel />}
    </div>
  );
}
