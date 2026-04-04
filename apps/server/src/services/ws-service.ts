/**
 * WebSocket service — handles WS message dispatch and room operations.
 *
 * Extracted from routes/ws.ts per the "no business logic in routes" rule.
 * The route only handles connection lifecycle; this service handles messaging.
 */

import type { WsClientMessage } from "@zapvol/common";

import { wsRoom } from "@/lib/ws-room";
import type { Database } from "@/db";
import { createChatExecutionService } from "@/services/chat-execution-service";

export function createWsService(db: Database) {
  const chatExecution = createChatExecutionService(db);

  return {
    /**
     * Dispatch a client WS message to the appropriate handler.
     */
    handleMessage(connectionId: string, userId: string, msg: WsClientMessage): void {
      switch (msg.type) {
        case "join":
          wsRoom.join(connectionId, msg.conversationId);
          break;

        case "leave":
          wsRoom.leave(connectionId, msg.conversationId);
          break;

        case "typing":
          wsRoom.broadcast(
            msg.conversationId,
            {
              type: "typing",
              conversationId: msg.conversationId,
              senderId: userId,
              senderType: "user",
              isTyping: msg.isTyping,
            },
            connectionId,
          );
          break;

        case "send_message":
          void this._handleSendMessage(connectionId, userId, msg.conversationId, msg.content, msg.agentId);
          break;

        case "abort":
          void this._handleAbort(connectionId, userId, msg.conversationId);
          break;

        default:
          wsRoom.send(connectionId, { type: "error", code: "UNKNOWN_TYPE", message: "Unknown message type" });
      }
    },

    async _handleSendMessage(
      connectionId: string,
      userId: string,
      conversationId: string,
      content: string,
      agentId?: string,
    ): Promise<void> {
      try {
        await chatExecution.execute(userId, conversationId, content, agentId);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to process message";
        wsRoom.send(connectionId, {
          type: "error",
          code: "EXECUTION_ERROR",
          message,
          conversationId,
        });
      }
    },

    async _handleAbort(connectionId: string, userId: string, conversationId: string): Promise<void> {
      try {
        await chatExecution.abort(userId, conversationId);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to abort";
        wsRoom.send(connectionId, { type: "error", code: "ABORT_ERROR", message, conversationId });
      }
    },
  };
}

export type WsService = ReturnType<typeof createWsService>;
