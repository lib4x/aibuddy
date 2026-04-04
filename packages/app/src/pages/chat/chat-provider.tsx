import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";

import type { ChatMessageItem, ChatSender } from "@zapvol/common";

import { useChat, useChatMessages } from "@/hooks/queries/use-chat";
import { useChatStream } from "@/hooks/use-chat-stream";
import type { WsStatus } from "@/hooks/use-websocket";

import { ChatContextProvider } from "./chat-context";

// ============================================================================
// Context value
// ============================================================================

export interface ChatContextValue {
  /** Conversation ID */
  conversationId: string;
  /** Conversation name */
  conversationName: string | null;
  /** Agent members in this conversation */
  agentMembers: ChatSender[];
  /** Merged message list: history + live + streaming */
  messages: ChatMessageItem[];
  /** Send a message via WS */
  sendMessage: (content: string) => void;
  /** Whether an agent is currently streaming */
  isStreaming: boolean;
  /** Abort current agent stream */
  abort: () => void;
  /** WS connection status */
  wsStatus: WsStatus;
  /** Toggle profile panel */
  showProfile: boolean;
  setShowProfile: Dispatch<SetStateAction<boolean>>;
}

// ============================================================================
// Provider
// ============================================================================

interface ChatProviderProps {
  chatId: string;
  children: ReactNode;
}

export function ChatProvider({ chatId, children }: ChatProviderProps) {
  const [showProfile, setShowProfile] = useState(false);

  // 0. Load conversation detail (includes agent members)
  const { data: conversation } = useChat(chatId);

  // 1. Load history via React Query
  const { data: historyMessages = [] } = useChatMessages(chatId);

  // 2. Real-time messages via WS
  const { liveMessages, streamingMessage, isStreaming, sendMessage, abort, wsStatus } = useChatStream(chatId);

  // 3. Merge: history + live + streaming (deduplicate by ID)
  const messages = useMemo(() => {
    const seen = new Set<string>();
    const merged: ChatMessageItem[] = [];

    for (const msg of historyMessages) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        merged.push(msg);
      }
    }

    for (const msg of liveMessages) {
      if (!seen.has(msg.id)) {
        seen.add(msg.id);
        merged.push(msg);
      }
    }

    if (streamingMessage && !seen.has(streamingMessage.id)) {
      merged.push(streamingMessage);
    }

    return merged;
  }, [historyMessages, liveMessages, streamingMessage]);

  const value: ChatContextValue = {
    conversationId: chatId,
    conversationName: conversation?.name ?? null,
    agentMembers: conversation?.members ?? [],
    messages,
    sendMessage,
    isStreaming,
    abort,
    wsStatus,
    showProfile: showProfile && !!chatId,
    setShowProfile,
  };

  return <ChatContextProvider value={value}>{children}</ChatContextProvider>;
}
