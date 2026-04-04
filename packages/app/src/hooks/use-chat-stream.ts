/**
 * Chat stream hook — manages real-time chat messages via WebSocket.
 *
 * Combines initial history (React Query) with live WS events to provide
 * a unified message list that updates in real-time.
 *
 * Handles: message:new, message:chunk, message:done, typing events.
 * Also handles: reconnect gap recovery, sidebar query invalidation.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { ChatMessageItem, WsServerMessage } from "@zapvol/common";

import { useWebSocket, useWsMessage, useWsRoom, type WsStatus } from "./use-websocket";

// ============================================================================
// State
// ============================================================================

interface StreamingMessage {
  id: string;
  conversationId: string;
  senderType: "user" | "agent";
  senderId: string | null;
  text: string;
  status: "streaming";
  createdAt: string;
}

interface ChatStreamState {
  /** New messages received via WS (not in initial query) */
  liveMessages: ChatMessageItem[];
  /** Currently streaming agent message */
  streaming: StreamingMessage | null;
  /** Who is typing */
  typingUsers: Map<string, { senderType: "user" | "agent"; isTyping: boolean }>;
}

type ChatStreamAction =
  | { type: "MESSAGE_NEW"; conversationId: string; message: ChatMessageItem }
  | { type: "MESSAGE_CHUNK"; conversationId: string; messageId: string; delta: string }
  | {
      type: "MESSAGE_DONE";
      conversationId: string;
      messageId: string;
      parts: unknown[];
      status: "completed" | "error" | "cancelled";
    }
  | { type: "TYPING"; conversationId: string; senderId: string; senderType: "user" | "agent"; isTyping: boolean }
  | { type: "ERROR"; conversationId: string }
  | { type: "RESET" };

function reducer(state: ChatStreamState, action: ChatStreamAction): ChatStreamState {
  switch (action.type) {
    case "MESSAGE_NEW": {
      const msg = action.message;

      // If this is a streaming agent message, track it separately
      if (msg.status === "streaming" && msg.senderType === "agent") {
        return {
          ...state,
          streaming: {
            id: msg.id,
            conversationId: action.conversationId,
            senderType: msg.senderType,
            senderId: msg.senderId,
            text: "",
            status: "streaming",
            createdAt: msg.createdAt,
          },
        };
      }

      // Completed message (e.g., user message) — add to live list
      return {
        ...state,
        liveMessages: [...state.liveMessages, msg],
      };
    }

    case "MESSAGE_CHUNK": {
      if (!state.streaming || state.streaming.id !== action.messageId) return state;

      return {
        ...state,
        streaming: {
          ...state.streaming,
          text: state.streaming.text + action.delta,
        },
      };
    }

    case "MESSAGE_DONE": {
      // Move streaming message to live messages as completed
      const finalMessage: ChatMessageItem = {
        id: action.messageId,
        conversationId: action.conversationId,
        senderType: state.streaming?.senderType ?? "agent",
        senderId: state.streaming?.senderId ?? null,
        parts: action.parts,
        status: action.status,
        isDeleted: false,
        createdAt: state.streaming?.createdAt ?? new Date().toISOString(),
      };

      return {
        ...state,
        streaming: null,
        liveMessages: [...state.liveMessages, finalMessage],
      };
    }

    case "TYPING": {
      const newTyping = new Map(state.typingUsers);
      if (action.isTyping) {
        newTyping.set(action.senderId, { senderType: action.senderType, isTyping: true });
      } else {
        newTyping.delete(action.senderId);
      }
      return { ...state, typingUsers: newTyping };
    }

    case "ERROR": {
      // If there's an active streaming message, finalize it with error status
      if (!state.streaming) return state;
      const errorMessage: ChatMessageItem = {
        id: state.streaming.id,
        conversationId: action.conversationId,
        senderType: state.streaming.senderType,
        senderId: state.streaming.senderId,
        parts: state.streaming.text ? [{ type: "text", text: state.streaming.text }] : [],
        status: "error" as const,
        isDeleted: false,
        createdAt: state.streaming.createdAt,
      };
      return {
        ...state,
        streaming: null,
        liveMessages: [...state.liveMessages, errorMessage],
      };
    }

    case "RESET":
      return { liveMessages: [], streaming: null, typingUsers: new Map() };

    default:
      return state;
  }
}

const initialState: ChatStreamState = {
  liveMessages: [],
  streaming: null,
  typingUsers: new Map(),
};

// ============================================================================
// Hook
// ============================================================================

export function useChatStream(conversationId: string | undefined) {
  const { send, status: wsStatus } = useWebSocket();
  const [state, dispatch] = useReducer(reducer, initialState);
  const queryClient = useQueryClient();
  const prevStatusRef = useRef<WsStatus>(wsStatus);

  // Join/leave room
  useWsRoom(conversationId);

  // Reconnect gap recovery: when WS reconnects, refetch messages to fill gaps
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = wsStatus;

    // Transition from disconnected/error → connected = reconnect
    if (wsStatus === "connected" && (prev === "disconnected" || prev === "error") && conversationId) {
      // Clear live messages (will be re-fetched from server)
      dispatch({ type: "RESET" });
      // Invalidate message history to refetch from server
      void queryClient.invalidateQueries({ queryKey: ["chat", "messages", conversationId] });
    }
  }, [wsStatus, conversationId, queryClient]);

  // Handle incoming WS messages
  useWsMessage(
    useCallback(
      (msg: WsServerMessage) => {
        if (!conversationId) return;

        // Only handle messages for our conversation
        if ("conversationId" in msg && msg.conversationId !== conversationId) return;

        switch (msg.type) {
          case "message:new":
            dispatch({
              type: "MESSAGE_NEW",
              conversationId: msg.conversationId,
              message: {
                id: msg.message.id,
                conversationId: msg.conversationId,
                senderType: msg.message.senderType,
                senderId: msg.message.senderId,
                parts: msg.message.parts,
                status: msg.message.status,
                isDeleted: false,
                createdAt: msg.message.createdAt,
              },
            });
            break;

          case "message:chunk":
            dispatch({
              type: "MESSAGE_CHUNK",
              conversationId: msg.conversationId,
              messageId: msg.messageId,
              delta: msg.delta,
            });
            break;

          case "message:done":
            dispatch({
              type: "MESSAGE_DONE",
              conversationId: msg.conversationId,
              messageId: msg.messageId,
              parts: msg.parts,
              status: msg.status,
            });
            // Invalidate sidebar chat list so lastMessage updates
            void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
            break;

          case "typing":
            dispatch({
              type: "TYPING",
              conversationId: msg.conversationId,
              senderId: msg.senderId,
              senderType: msg.senderType,
              isTyping: msg.isTyping,
            });
            break;

          case "error":
            if (conversationId) {
              dispatch({ type: "ERROR", conversationId });
            }
            break;
        }
      },
      [conversationId, queryClient],
    ),
  );

  // Actions
  const sendMessage = useCallback(
    (content: string, agentId?: string) => {
      if (!conversationId) return;
      send({
        type: "send_message",
        conversationId,
        content,
        agentId,
      });
    },
    [conversationId, send],
  );

  const sendTyping = useCallback(
    (isTyping: boolean) => {
      if (!conversationId) return;
      send({ type: "typing", conversationId, isTyping });
    },
    [conversationId, send],
  );

  const abort = useCallback(() => {
    if (!conversationId) return;
    send({ type: "abort", conversationId });
  }, [conversationId, send]);

  // Build the streaming message as a ChatMessageItem for the message list
  const streamingAsMessage: ChatMessageItem | null = useMemo(() => {
    if (!state.streaming) return null;
    return {
      id: state.streaming.id,
      conversationId: state.streaming.conversationId,
      senderType: state.streaming.senderType,
      senderId: state.streaming.senderId,
      parts: state.streaming.text ? [{ type: "text", text: state.streaming.text }] : [],
      status: "streaming" as const,
      isDeleted: false,
      createdAt: state.streaming.createdAt,
    };
  }, [state.streaming]);

  return {
    /** New messages from WS (to append to query history) */
    liveMessages: state.liveMessages,
    /** Currently streaming message (or null) */
    streamingMessage: streamingAsMessage,
    /** Whether agent is currently streaming */
    isStreaming: state.streaming !== null,
    /** Who is typing */
    typingUsers: state.typingUsers,
    /** WS connection status */
    wsStatus,
    /** Send a message to the conversation */
    sendMessage,
    /** Send typing indicator */
    sendTyping,
    /** Abort current agent stream */
    abort,
  };
}
