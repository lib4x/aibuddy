/**
 * WebSocket service — handles WS message dispatch and room operations.
 *
 * Extracted from routes/ws.ts per the "no business logic in routes" rule.
 * The route only handles connection lifecycle; this service handles messaging.
 */

import { receivedMessageSchema, type WsClientMessage } from "@aibuddy/common";

import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import type { ChatOrchestrator } from "@/services/chat-orchestrator";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

const log = createLogger("ws-service");

export interface WsServiceDeps {
  taskOrchestrator: TaskOrchestrator;
  chatExecution: ChatOrchestrator;
}

/**
 * WebSocket message service — dispatches inbound client WS messages to the
 * appropriate handler and performs room operations. One instance per server.
 */
export interface WsService {
  /** Dispatch a client WS message to the appropriate handler. */
  handleMessage(connectionId: string, userId: string, msg: WsClientMessage): void;
}

export function createWsService(deps: WsServiceDeps): WsService {
  const { taskOrchestrator, chatExecution } = deps;

  async function handleSendMessage(
    connectionId: string,
    userId: string,
    conversationId: string,
    content: string,
    agentId?: string,
    files?: Array<{ path: string; filename?: string; mediaType?: string }>,
  ): Promise<void> {
    try {
      await chatExecution.execute(userId, conversationId, content, agentId, files);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to process message";
      wsHub.send(connectionId, {
        type: "error",
        code: "EXECUTION_ERROR",
        message,
        conversationId,
      });
    }
  }

  async function handleAbort(connectionId: string, userId: string, conversationId: string): Promise<void> {
    try {
      await chatExecution.abort(userId, conversationId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to abort";
      wsHub.send(connectionId, { type: "error", code: "ABORT_ERROR", message, conversationId });
    }
  }

  async function handleClearConversation(connectionId: string, userId: string, conversationId: string): Promise<void> {
    try {
      await chatExecution.clearConversation(userId, conversationId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to clear conversation";
      wsHub.send(connectionId, { type: "error", code: "CLEAR_ERROR", message, conversationId });
    }
  }

  async function handleChatResume(
    connectionId: string,
    userId: string,
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    try {
      await chatExecution.resumeChatStream(connectionId, userId, conversationId, messageId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to resume stream";
      wsHub.send(connectionId, { type: "error", code: "RESUME_ERROR", message, conversationId });
    }
  }

  async function handleToolOutput(
    connectionId: string,
    userId: string,
    conversationId: string,
    messageId: string,
    toolCallId: string,
    output: unknown,
  ): Promise<void> {
    try {
      await chatExecution.submitToolOutput(userId, conversationId, messageId, toolCallId, output);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to submit tool output";
      wsHub.send(connectionId, {
        type: "error",
        code: "TOOL_OUTPUT_ERROR",
        message,
        conversationId,
      });
    }
  }

  async function handleTaskStreamStart(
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
      wsHub.send(connectionId, { type: "task:stream:error", taskId, code: "invalid_body", message });
      return;
    }

    log.info("task.ws_started", { connectionId, userId, taskId });
    try {
      await taskOrchestrator.executeWs(taskId, userId, body, (frame) => wsHub.send(connectionId, frame));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to start task stream";
      log.error("task.ws_execution_failed", { connectionId, userId, taskId, error: message });
      wsHub.send(connectionId, { type: "task:stream:error", taskId, code: "execution_error", message });
    }
  }

  async function handleTaskStreamAbort(connectionId: string, userId: string, taskId: string): Promise<void> {
    log.info("task.ws_abort_requested", { connectionId, userId, taskId });
    try {
      await taskOrchestrator.abort(userId, taskId);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to abort task";
      log.error("task.ws_abort_failed", { connectionId, userId, taskId, error: message });
      wsHub.send(connectionId, { type: "task:stream:error", taskId, code: "abort_error", message });
    }
  }

  return {
    handleMessage(connectionId: string, userId: string, msg: WsClientMessage): void {
      switch (msg.type) {
        case "pong":
          // 心跳响应 —— route 的 onMessage 已 touch lastActivityAt,这里不必再做。
          // 单独 case 是为了让 default 分支不把它当作未知类型回 UNKNOWN_TYPE error。
          break;

        case "join":
          wsHub.join(connectionId, msg.conversationId);
          break;

        case "leave":
          wsHub.leave(connectionId, msg.conversationId);
          break;

        case "typing":
          wsHub.broadcast(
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
          void handleSendMessage(connectionId, userId, msg.conversationId, msg.content, msg.agentId, msg.files);
          break;

        case "chat:tool:output":
          void handleToolOutput(connectionId, userId, msg.conversationId, msg.messageId, msg.toolCallId, msg.output);
          break;

        case "chat:resume":
          void handleChatResume(connectionId, userId, msg.conversationId, msg.messageId);
          break;

        case "abort":
          void handleAbort(connectionId, userId, msg.conversationId);
          break;

        case "chat:clear":
          void handleClearConversation(connectionId, userId, msg.conversationId);
          break;

        case "task:stream:start":
          void handleTaskStreamStart(connectionId, userId, msg.taskId, msg.body);
          break;

        case "task:stream:abort":
          void handleTaskStreamAbort(connectionId, userId, msg.taskId);
          break;

        default:
          wsHub.send(connectionId, { type: "error", code: "UNKNOWN_TYPE", message: "Unknown message type" });
      }
    },
  };
}
