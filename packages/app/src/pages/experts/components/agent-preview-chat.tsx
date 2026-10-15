import { ChatProvider } from "@/pages/chat/chat-provider";
import { MessageInput } from "@/pages/chat/components/message-input";
import { MessageList } from "@/pages/chat/components/message-list";

export function AgentPreviewChat({ conversationId }: { conversationId: string }) {
  return (
    <ChatProvider chatId={conversationId}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <MessageList />
        </div>
        <div className="shrink-0 border-t">
          <MessageInput />
        </div>
      </div>
    </ChatProvider>
  );
}
