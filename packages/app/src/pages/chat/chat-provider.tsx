import { useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { isToolUIPart } from "ai";

import { extractToolName } from "@zapvol/common";
import type { ChatConversationDetail, ChatMessageItem, ChatSender, ZapvolToolPart } from "@zapvol/common";

import { useChat, useChatMessages } from "@/hooks/queries/use-chat";
import { useChatStream } from "@/hooks/use-chat-stream";
import type { WsStatus } from "@/hooks/use-websocket";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { ChatContextProvider } from "./chat-context";

/**
 * Extract a HITL tool part from the most recent agent message — if its last
 * tool call is awaitsUser + input-available, the input box should switch to
 * the InputControl (ask_user_question form) or disable (confirm). Returns
 * null when no HITL is pending.
 *
 * Mirrors `extractHitlPart` in pages/task/hooks/use-task-messages.ts but
 * adapts to ChatMessageItem (parts is unknown[] here, ZapvolMessagePart[]
 * over in task; both share the runtime tool-part shape).
 */
function extractChatHitl(messages: ChatMessageItem[]): { messageId: string; part: ZapvolToolPart } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.senderType !== "agent") continue;
    for (const rawPart of msg.parts) {
      const part = rawPart as ZapvolToolPart;
      if (!isToolUIPart(part)) continue;
      const toolName = extractToolName(part.type);
      const config = clientToolConfigs[toolName];
      if (config?.awaitsUser && (part as { state?: string }).state === "input-available") {
        return { messageId: msg.id, part };
      }
    }
    return null; // only inspect the most recent agent message
  }
  return null;
}

// ============================================================================
// Context value
// ============================================================================

export interface ChatContextValue {
  /** Conversation ID */
  conversationId: string;
  /** Conversation name */
  conversationName: string | null;
  /** Full conversation detail (null while loading). Use this for channel-specific fields. */
  conversation: ChatConversationDetail | null;
  /** Agent members in this conversation */
  agentMembers: ChatSender[];
  /** Merged message list: history + live + streaming */
  messages: ChatMessageItem[];
  /**
   * Send a message via WS. Optional `agentId` targets a specific agent (used
   * by channel @-mentions). Optional `files` carries uploaded attachments —
   * each entry must have the sandbox `path` + `uploadId` from `/api/attachments`.
   */
  sendMessage: (
    content: string,
    agentId?: string,
    files?: Array<{ path: string; filename?: string; mediaType?: string; uploadId?: string }>,
  ) => void;
  /** HITL: submit tool output (e.g. `ask_user_question` form) for a pending tool call. */
  addToolOutput: (messageId: string, toolCallId: string, output: unknown) => void;
  /**
   * Active HITL tool part — populated when the last agent message has an
   * awaitsUser tool call sitting at `input-available`. MessageInput uses
   * this to swap the textarea for the tool's `inputControl` (or to disable
   * the textarea when the form is embedded inline in the message-stream
   * component instead, e.g. confirm).
   */
  hitlToolPart: ZapvolToolPart | null;
  /** Message id that holds the HITL tool part — needed for addToolOutput. */
  hitlMessageId: string | null;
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

  // Close the detail overlay when switching conversations — the provider isn't
  // remounted on a route-param change, so showProfile would otherwise persist
  // and the panel would stay open (showing the new conversation's detail).
  useEffect(() => {
    setShowProfile(false);
  }, [chatId]);

  // 0. Load conversation detail (includes agent members)
  const { data: conversation } = useChat(chatId);

  // 1. Load history via React Query
  const { data: historyMessages = [] } = useChatMessages(chatId);

  // 2. Real-time messages via WS
  const { liveMessages, streamingMessage, isStreaming, sendMessage, abort, wsStatus, addToolOutput } =
    useChatStream(chatId);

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

  const hitl = useMemo(() => extractChatHitl(messages), [messages]);

  const value: ChatContextValue = {
    conversationId: chatId,
    conversationName: conversation?.name ?? null,
    conversation: conversation ?? null,
    agentMembers: conversation?.members ?? [],
    messages,
    sendMessage,
    addToolOutput,
    hitlToolPart: hitl?.part ?? null,
    hitlMessageId: hitl?.messageId ?? null,
    isStreaming,
    abort,
    wsStatus,
    showProfile: showProfile && !!chatId,
    setShowProfile,
  };

  return <ChatContextProvider value={value}>{children}</ChatContextProvider>;
}
