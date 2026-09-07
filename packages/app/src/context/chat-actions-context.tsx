"use client";

import { createContext, useContext } from "react";

/**
 * Chat actions available to tool components rendered inside a conversation.
 *
 * Tool components normally only get `addToolOutput` (resume a HITL turn). Some
 * components — notably `suggest_actions` chips — need to SEND A NEW USER MESSAGE
 * (a quick reply that starts a fresh turn). Rather than thread `sendMessage`
 * through AgentConversation → AgentMessage → MessageBody → each component, the
 * hosting conversation provides it via this context; components read it directly.
 * Absent (a conversation that doesn't supply it) → the action is a no-op.
 */
export interface ChatActions {
  /** Send a plain-text user message into this conversation (starts a new turn). */
  sendMessage: (text: string) => void;
}

const ChatActionsContext = createContext<ChatActions | null>(null);

export const ChatActionsProvider = ChatActionsContext.Provider;

/** Read the hosting conversation's actions, or null when none is provided. */
export function useChatActions(): ChatActions | null {
  return useContext(ChatActionsContext);
}
