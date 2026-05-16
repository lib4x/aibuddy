import { useActiveToolCallId } from "@/stores/tool-store";

import { useChatContext } from "./chat-context";
import { ChannelDetailPanel } from "./components/channel-detail-panel";
import { ChatDetailPanel } from "./components/chat-detail-panel";
import { ChatToolPanel } from "./components/chat-tool-panel";
import { MessageHeader } from "./components/message-header";
import { MessageInput } from "./components/message-input";
import { MessageList } from "./components/message-list";

export function ChatView() {
  const { conversation } = useChatContext();
  const isChannel = conversation?.type === "channel";
  // Right-side slot rules:
  //   - tool active (team_create etc.) → ChatToolPanel (collaborative,
  //     side-by-side with chat so users can watch member streams)
  //   - direct chat → ChatDetailPanel (agent profile)
  //   - channel → ChannelDetailPanel is a Dialog (modal), NOT in this slot.
  //     Rendered always so it can open from anywhere; gated by showProfile.
  const activeToolCallId = useActiveToolCallId();

  return (
    <div className="flex min-w-0 flex-1 flex-row overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <MessageHeader />
        <MessageList />
        <MessageInput />
      </div>
      {activeToolCallId ? <ChatToolPanel /> : !isChannel && <ChatDetailPanel />}
      {/* Modal — visibility controlled internally via showProfile. Renders
          for channels only; non-channels skip this entire subtree. */}
      {isChannel && <ChannelDetailPanel />}
    </div>
  );
}
