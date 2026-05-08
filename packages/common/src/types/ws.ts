/**
 * WebSocket protocol types for real-time chat communication.
 *
 * Client → Server: actions the client initiates.
 * Server → Client: events the server pushes.
 *
 * All messages are JSON-encoded with a `type` discriminator.
 */

// ============================================================================
// Client → Server
// ============================================================================

export interface WsJoinRoom {
  type: "join";
  conversationId: string;
}

export interface WsLeaveRoom {
  type: "leave";
  conversationId: string;
}

export interface WsSendMessage {
  type: "send_message";
  conversationId: string;
  content: string;
  /** Optional: target a specific agent in a group chat */
  agentId?: string;
}

export interface WsTyping {
  type: "typing";
  conversationId: string;
  isTyping: boolean;
}

export interface WsAbort {
  type: "abort";
  conversationId: string;
}

/**
 * HITL — submit a structured tool output for an existing assistant message's
 * pending tool call. After server resolves the tool part, it broadcasts
 * `message:updated` and triggers a fresh agent round.
 */
export interface WsChatToolOutput {
  type: "chat:tool:output";
  conversationId: string;
  messageId: string;
  toolCallId: string;
  output: unknown;
}

/**
 * Task streaming — start a task agent run over WS.
 * `body` follows `ReceivedMessageInput` (validated server-side by receivedMessageSchema).
 */
export interface WsTaskStreamStart {
  type: "task:stream:start";
  taskId: string;
  body: unknown;
}

export interface WsTaskStreamAbort {
  type: "task:stream:abort";
  taskId: string;
}

export type WsClientMessage =
  | WsJoinRoom
  | WsLeaveRoom
  | WsSendMessage
  | WsTyping
  | WsAbort
  | WsChatToolOutput
  | WsTaskStreamStart
  | WsTaskStreamAbort;

// ============================================================================
// Server → Client
// ============================================================================

export interface WsMessageNew {
  type: "message:new";
  conversationId: string;
  message: {
    id: string;
    senderType: "user" | "agent";
    senderId: string | null;
    parts: unknown[];
    status: "completed" | "streaming";
    createdAt: string;
  };
}

export interface WsMessageChunk {
  type: "message:chunk";
  conversationId: string;
  messageId: string;
  /** Text delta for streaming */
  delta: string;
}

export interface WsMessageDone {
  type: "message:done";
  conversationId: string;
  messageId: string;
  /** Final parts array after stream completes */
  parts: unknown[];
  status: "completed" | "error" | "cancelled";
}

/**
 * In-place edit to an existing message's parts (e.g. HITL tool resolved).
 * Independent of the streaming protocol; clients overwrite the message's
 * parts array in their local state.
 */
export interface WsMessageUpdated {
  type: "message:updated";
  conversationId: string;
  messageId: string;
  parts: unknown[];
}

export interface WsAgentState {
  type: "agent:state";
  conversationId: string;
  messageId: string;
  state: string;
  stateType?: string;
}

export interface WsTypingEvent {
  type: "typing";
  conversationId: string;
  senderId: string;
  senderType: "user" | "agent";
  isTyping: boolean;
}

export interface WsMemberPresence {
  type: "presence";
  conversationId: string;
  memberId: string;
  memberType: "user" | "agent";
  status: "online" | "offline";
}

export interface WsError {
  type: "error";
  code: string;
  message: string;
  conversationId?: string;
  taskId?: string;
}

/**
 * Task streaming — one UIMessageChunk frame from `createUIMessageStream`.
 * `frame` is passthrough JSON (AI SDK v6 UI Message Stream protocol chunk).
 */
export interface WsTaskStreamFrame {
  type: "task:stream:frame";
  taskId: string;
  frame: unknown;
}

export interface WsTaskStreamEnd {
  type: "task:stream:end";
  taskId: string;
}

export interface WsTaskStreamError {
  type: "task:stream:error";
  taskId: string;
  code: string;
  message: string;
}

/**
 * Chat streaming — one UIMessageChunk frame for an assistant message inside a
 * conversation. Mirrors the task stream protocol but keyed on conversationId +
 * messageId so the client reducer can update the right streaming entry. Used
 * for delivering text-delta / tool-input / tool-output / reasoning chunks.
 */
export interface WsChatStreamFrame {
  type: "chat:stream:frame";
  conversationId: string;
  messageId: string;
  frame: unknown;
}

export interface WsChatStreamEnd {
  type: "chat:stream:end";
  conversationId: string;
  messageId: string;
}

export interface WsChatStreamError {
  type: "chat:stream:error";
  conversationId: string;
  messageId: string;
  code: string;
  message: string;
}

export type WsServerMessage =
  | WsMessageNew
  | WsMessageChunk
  | WsMessageDone
  | WsMessageUpdated
  | WsAgentState
  | WsTypingEvent
  | WsMemberPresence
  | WsError
  | WsTaskStreamFrame
  | WsTaskStreamEnd
  | WsTaskStreamError
  | WsChatStreamFrame
  | WsChatStreamEnd
  | WsChatStreamError;
