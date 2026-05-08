import { useChatContext } from "./chat-context";
import { ChannelDetailPanel } from "./components/channel-detail-panel";
import { ChatDetailPanel } from "./components/chat-detail-panel";
import { MessageHeader } from "./components/message-header";
import { MessageInput } from "./components/message-input";
import { MessageList } from "./components/message-list";

export function ChatView() {
  const { conversation } = useChatContext();
  const isChannel = conversation?.type === "channel";

  return (
    <div className="flex min-w-0 flex-1 flex-row overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <MessageHeader />
        <MessageList />
        <MessageInput />
      </div>
      {isChannel ? <ChannelDetailPanel /> : <ChatDetailPanel />}
    </div>
  );
}
