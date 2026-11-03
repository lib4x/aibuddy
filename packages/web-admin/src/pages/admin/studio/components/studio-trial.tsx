import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { useChatContext } from "@aibuddy/app/pages/chat/chat-context";
import { ChatProvider } from "@aibuddy/app/pages/chat/chat-provider";
import { MessageInput } from "@aibuddy/app/pages/chat/components/message-input";
import { MessageList } from "@aibuddy/app/pages/chat/components/message-list";

function TrialContent({
  input,
  initialInput,
  onInitialInputSent,
}: {
  input?: string;
  initialInput?: string;
  onInitialInputSent?: () => void;
}) {
  const { t } = useTranslation("studio");
  const chat = useChatContext();
  const { isLoading, wsStatus, messages, sendMessage } = chat;
  const [submitted, setSubmitted] = useState(false);
  const started = submitted || chat.messages.some((m) => m.senderType === "user");
  const sent = useRef(false);
  useEffect(() => {
    if (!initialInput || sent.current || isLoading || wsStatus !== "connected") return;
    sent.current = true;
    if (!messages.some((message) => message.senderType === "user")) sendMessage(initialInput);
    onInitialInputSent?.();
  }, [initialInput, onInitialInputSent, isLoading, wsStatus, messages, sendMessage]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {input && !started && (
        <div className="space-y-3 border-b p-5">
          <p className="text-muted-foreground text-sm">{t("workspace.readyToRun")}</p>
          <SaveButton
            label={t("workspace.sendTask")}
            icon={Play}
            pending={false}
            disabled={chat.isLoading || chat.wsStatus !== "connected"}
            onClick={() => {
              setSubmitted(true);
              chat.sendMessage(input);
            }}
          />
          {chat.wsStatus !== "connected" && (
            <p className="text-muted-foreground text-xs" role="status">
              {t("workspace.connecting")}
            </p>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <MessageList />
      </div>
      {(!input || started) && (
        <div className="border-t">
          <MessageInput />
        </div>
      )}
    </div>
  );
}
export function StudioTrial({
  conversationId,
  input,
  initialInput,
  onInitialInputSent,
}: {
  conversationId: string;
  input?: string;
  initialInput?: string;
  onInitialInputSent?: () => void;
}) {
  return (
    <ChatProvider chatId={conversationId}>
      <TrialContent input={input} initialInput={initialInput} onInitialInputSent={onInitialInputSent} />
    </ChatProvider>
  );
}
