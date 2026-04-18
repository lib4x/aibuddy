/**
 * WebSocket service — handles WS message dispatch and room operations.
 *
 * Extracted from routes/ws.ts per the "no business logic in routes" rule.
 * The route only handles connection lifecycle; this service handles messaging.
 */

import { receivedMessageSchema, type WsClientMessage } from "@zapvol/common";

import { createLogger } from "@/lib/logger";
import { wsRoom } from "@/lib/ws-room";
import { createChatExecutionService } from "@/services/chat-execution-service";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

const log = createLogger("ws-service");

export interface WsServiceDeps {
  taskOrchestrator: TaskOrchestrator;
}

export function createWsService(deps: WsServiceDeps) {
  const chatExecution = createChatExecutionService();
  const { taskOrchestrator } = deps;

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

        case "task:stream:start":
          void this._handleTaskStreamStart(connectionId, userId, msg.taskId, msg.body);
          break;

        case "task:stream:abort":
          void this._handleTaskStreamAbort(connectionId, userId, msg.taskId);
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

    async _handleTaskStreamStart(
      connectionId: string,
      userId: string,
      taskId: string,
      rawBody: unknown,
    ): Promise<void> {
      let body;
      try {
        body = receivedMessageSchema.parse(rawBody);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Invalid message body";
        log.warn("task.ws_invalid_body", { connectionId, userId, taskId, error: message });
        wsRoom.send(connectionId, { type: "task:stream:error", taskId, code: "invalid_body", message });
        return;
      }

      log.info("task.ws_started", { connectionId, userId, taskId });
      try {
        await taskOrchestrator.executeWs(taskId, userId, body, (frame) => wsRoom.send(connectionId, frame));
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to start task stream";
        log.error("task.ws_execution_failed", { connectionId, userId, taskId, error: message });
        wsRoom.send(connectionId, { type: "task:stream:error", taskId, code: "execution_error", message });
      }
    },

    async _handleTaskStreamAbort(connectionId: string, userId: string, taskId: string): Promise<void> {
      log.info("task.ws_abort_requested", { connectionId, userId, taskId });
      try {
        await taskOrchestrator.abort(userId, taskId);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to abort task";
        log.error("task.ws_abort_failed", { connectionId, userId, taskId, error: message });
        wsRoom.send(connectionId, { type: "task:stream:error", taskId, code: "abort_error", message });
      }
    },
  };
}

export type WsService = ReturnType<typeof createWsService>;
