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

export type WsServerMessage =
  | WsMessageNew
  | WsMessageChunk
  | WsMessageDone
  | WsAgentState
  | WsTypingEvent
  | WsMemberPresence
  | WsError
  | WsTaskStreamFrame
  | WsTaskStreamEnd
  | WsTaskStreamError;
