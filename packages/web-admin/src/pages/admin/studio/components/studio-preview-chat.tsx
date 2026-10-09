import { ChatProvider } from "@aibuddy/app/pages/chat/chat-provider";
import { MessageInput } from "@aibuddy/app/pages/chat/components/message-input";
import { MessageList } from "@aibuddy/app/pages/chat/components/message-list";

interface StudioPreviewChatProps {
  conversationId: string;
  onClose: () => void;
}

export function StudioPreviewChat({ conversationId }: StudioPreviewChatProps) {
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
