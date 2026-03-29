import { ChatProvider } from "./chat-provider";
import { ChatView } from "./chat-view";

export function ChatDetailPage({ id }: { id: string }) {
  return (
    <ChatProvider chatId={id}>
      <ChatView />
    </ChatProvider>
  );
}
