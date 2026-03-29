import { useEffect } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";

import { useChatContext } from "../chat-context";
import { Message } from "../data";
import { ContactMessage } from "./contact-message";
import { MyMessage } from "./my-message";

dayjs.extend(relativeTime);

export interface MessageType {
  message: Message;
  i: number;
  isLastMessageOfGroup: (message: Message, i: number) => boolean;
  isFirstMessageOfGroup: (message: Message, i: number) => boolean;
}

export function MessageList() {
  const { currentChat } = useChatContext();

  useEffect(() => {
    if (!currentChat) return;
    const scroll = document.querySelector("[data-conversation-panel]");
    scroll?.scrollTo({ top: scroll.scrollHeight });
  }, [currentChat, currentChat?.messages.length]);

  if (!currentChat) return null;

  const isFirstMessageOfGroup: MessageType["isFirstMessageOfGroup"] = (message, i) => {
    return i === 0 || (currentChat.messages[i - 1] && currentChat.messages[i - 1].isMe !== message.isMe);
  };

  const isLastMessageOfGroup: MessageType["isLastMessageOfGroup"] = (message, i) => {
    return (
      currentChat.messages.length - 1 === i ||
      (currentChat.messages[i + 1] && currentChat.messages[i + 1].isMe !== message.isMe)
    );
  };

  return (
    <div
      data-conversation-panel
      data-conversation-panel-id={currentChat.id}
      className="grow overflow-y-auto py-5 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded"
    >
      <div className="mx-auto max-w-5xl px-4">
        {currentChat.messages.map((message, i) =>
          message.isMe ? (
            <MyMessage key={message.id} {...{ isLastMessageOfGroup, isFirstMessageOfGroup, message, i }} />
          ) : (
            <ContactMessage
              key={message.id}
              {...{
                isLastMessageOfGroup,
                isFirstMessageOfGroup,
                profile: currentChat.profile,
                message,
                i,
              }}
            />
          ),
        )}
      </div>
    </div>
  );
}
