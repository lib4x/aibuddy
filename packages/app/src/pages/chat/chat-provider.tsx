import { Dispatch, ReactNode, SetStateAction, useState } from "react";

import { ChatContextProvider } from "./chat-context";
import { Chat, fakeChats } from "./data";

export interface ChatContextValue {
  chats: Chat[];
  currentChat: Chat | undefined;
  newMessage: (chatId: string, data: { content: string }) => void;
  setActiveChatId: Dispatch<SetStateAction<string>>;
  showProfile: boolean;
  setShowProfile: Dispatch<SetStateAction<boolean>>;
}

interface ChatProviderProps {
  chatId: string;
  children: ReactNode;
}

export function ChatProvider({ chatId, children }: ChatProviderProps) {
  const [chats, setChats] = useState<Chat[]>(fakeChats);
  const [activeChatId, setActiveChatId] = useState<string>(chatId);
  const [showProfile, setShowProfile] = useState<boolean>(false);

  const currentChat = chats.find((chat) => chat.id === activeChatId);

  const newMessage = (chatId: string, data: { content: string }): void => {
    const now = new Date();
    const chatIndex = chats.findIndex((chat) => chat.id === chatId);

    if (chatIndex === -1) return;

    const chat = { ...chats[chatIndex] };

    chat.messages = [
      ...chat.messages,
      {
        id: crypto.randomUUID(),
        content: data.content,
        createdAt: now,
        isMe: true,
      },
    ];

    chat.lastMessage = {
      content: data.content,
      createdAt: now,
    };

    chat.unreadCount = 0;

    const updatedChats = [chat, ...chats.slice(0, chatIndex), ...chats.slice(chatIndex + 1)];
    setChats(updatedChats);
  };

  const value: ChatContextValue = {
    chats,
    currentChat,
    newMessage,
    setActiveChatId,
    showProfile: showProfile && !!activeChatId,
    setShowProfile,
  };

  return <ChatContextProvider value={value}>{children}</ChatContextProvider>;
}
