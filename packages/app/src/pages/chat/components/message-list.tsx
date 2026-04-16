import { useEffect } from "react";

import type { ChatMessageItem } from "@zapvol/common";

import { useChatContext } from "../chat-context";
import { ContactMessage } from "./contact-message";
import { MyMessage } from "./my-message";

export interface MessageProps {
  message: ChatMessageItem;
  i: number;
  isLastMessageOfGroup: (message: ChatMessageItem, i: number) => boolean;
  isFirstMessageOfGroup: (message: ChatMessageItem, i: number) => boolean;
}

export function MessageList() {
  const { messages, conversationId } = useChatContext();

  useEffect(() => {
    const scroll = document.querySelector("[data-conversation-panel]");
    scroll?.scrollTo({ top: scroll.scrollHeight });
  }, [conversationId, messages.length]);

  if (messages.length === 0) return null;

  const isFirstMessageOfGroup: MessageProps["isFirstMessageOfGroup"] = (message, i) => {
    return i === 0 || messages[i - 1].senderType !== message.senderType;
  };

  const isLastMessageOfGroup: MessageProps["isLastMessageOfGroup"] = (message, i) => {
    return i === messages.length - 1 || messages[i + 1].senderType !== message.senderType;
  };

  return (
    <div
      data-conversation-panel
      data-conversation-panel-id={conversationId}
      className="grow overflow-y-auto py-5 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded"
    >
      <div className="font-prose mx-auto max-w-5xl px-4">
        {messages.map((message, i) =>
          message.senderType === "user" ? (
            <MyMessage key={message.id} {...{ isLastMessageOfGroup, isFirstMessageOfGroup, message, i }} />
          ) : (
            <ContactMessage key={message.id} {...{ isLastMessageOfGroup, isFirstMessageOfGroup, message, i }} />
          ),
        )}
      </div>
    </div>
  );
}
