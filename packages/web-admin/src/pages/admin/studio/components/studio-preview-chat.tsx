import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import { ChatProvider } from "@aibuddy/app/pages/chat/chat-provider";
import { MessageInput } from "@aibuddy/app/pages/chat/components/message-input";
import { MessageList } from "@aibuddy/app/pages/chat/components/message-list";

interface StudioPreviewChatProps {
  conversationId: string;
  onClose: () => void;
}

export function StudioPreviewChat({ conversationId, onClose }: StudioPreviewChatProps) {
  const { t } = useTranslation("studio");

  return (
    <ChatProvider chatId={conversationId}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border">
        <div className="flex shrink-0 items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">{t("preview.title")}</span>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onClose}>
              {t("preview.back")}
            </Button>
            <Button variant="ghost" size="icon" className="size-6" onClick={onClose}>
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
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
