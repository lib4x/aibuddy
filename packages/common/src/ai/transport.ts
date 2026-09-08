/**
 * AI SDK transport helpers — shared between client platforms.
 * Ported from myna's transport.ts.
 */

import { isToolUIPart } from "ai";
import type { UIMessage } from "ai";

export interface SendMessagesRequestParams {
  id: string;
  trigger: string;
  messageId?: string;
  messages: UIMessage[];
}

export interface ReconnectToStreamRequestParams {
  id: string;
  /** Absolute API origin in prod (e.g. https://api.aibuddy.day); empty → relative path. */
  apiBase?: string;
}

/**
 * Build send messages request body.
 *
 * Two scenarios:
 * 1. User message → send the user message directly
 * 2. Tool result → extract tool invocations from assistant message
 */
export function buildSendMessagesRequest(params: SendMessagesRequestParams) {
  const { id, trigger, messageId, messages } = params;
  const lastMessage = messages[messages.length - 1];

  if (!lastMessage) {
    throw new Error("[Transport] No messages to send");
  }

  // User message → send user input
  if (lastMessage.role === "user") {
    return {
      body: { id, trigger, messageId, message: lastMessage },
    };
  }

  // Assistant message → send tool invocation results
  if (lastMessage.role === "assistant") {
    const toolInvocations = extractLastStepToolInvocations(lastMessage);
    if (toolInvocations.length === 0) {
      throw new Error("[Transport] No tool invocations found in the last assistant message step");
    }
    return {
      body: { id, trigger, messageId, toolInvocations },
    };
  }

  throw new Error(`[Transport] Unexpected message role: ${lastMessage.role}`);
}

/**
 * Build reconnect-to-stream request.
 */
export function buildReconnectToStreamRequest(params: ReconnectToStreamRequestParams) {
  return {
    api: `${params.apiBase ?? ""}/api/tasks/${params.id}/stream`,
  };
}

/**
 * Extract tool invocations from the last step of an assistant message.
 */
function extractLastStepToolInvocations(message: UIMessage): unknown[] {
  const lastStepStartIndex = message.parts.reduce(
    (lastIndex, part, index) => (part.type === "step-start" ? index : lastIndex),
    -1,
  );

  return message.parts
    .slice(lastStepStartIndex + 1)
    .filter(isToolUIPart)
    .filter((part) => !part.providerExecuted);
}
