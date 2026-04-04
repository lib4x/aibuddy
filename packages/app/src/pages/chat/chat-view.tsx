import { Island } from "@/components/layout/island";

import { ChatDetailPanel } from "./components/chat-detail-panel";
import { MessageHeader } from "./components/message-header";
import { MessageInput } from "./components/message-input";
import { MessageList } from "./components/message-list";

export function ChatView() {
  return (
    <Island className="flex min-w-0 flex-1 flex-row overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <MessageHeader />
        <MessageList />
        <MessageInput />
      </div>
      <ChatDetailPanel />
    </Island>
  );
}
