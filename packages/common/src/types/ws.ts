/**
 * WebSocket protocol types for real-time chat communication.
 *
 * Client → Server: actions the client initiates.
 * Server → Client: events the server pushes.
 *
 * All messages are JSON-encoded with a `type` discriminator.
 */

import type { TeamChangeType, TeamMemberRunStatus } from "./team";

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
  /** File attachments — staged via /api/attachments before send. Each entry
   *  carries the sandbox `path` + `uploadId` returned by the endpoint; the
   *  uploadId lets the run-start seed locate the staged bytes. */
  files?: Array<{
    path: string;
    filename?: string;
    mediaType?: string;
    uploadId?: string;
  }>;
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
 * Clear a conversation's transcript — deletes every message + its compaction
 * state (rolling summary) while KEEPING the conversation, its members, and
 * settings. Distinct from deleting the channel. Refused server-side while an
 * agent is actively responding (stop it first).
 */
export interface WsClearConversation {
  type: "chat:clear";
  conversationId: string;
}

/**
 * HITL — submit a structured tool output for an existing assistant message's
 * pending tool call. After server resolves the tool part, it broadcasts
 * `message:updated` and triggers a fresh agent turn.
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

/**
 * Chat streaming — replay a still-buffered agent message's chunks to this
 * connection after a reconnect. Server reads the Redis stream buffer (the same
 * one the live room broadcast tee'd into) and re-sends `chat:stream:frame` +
 * `chat:stream:end` point-to-point. No-op if the message already finished.
 */
export interface WsChatResume {
  type: "chat:resume";
  conversationId: string;
  messageId: string;
}

/** 客户端响应服务端 ping 的 pong 帧。仅用于心跳,无附加数据。 */
export interface WsPong {
  type: "pong";
}

export type WsClientMessage =
  | WsJoinRoom
  | WsLeaveRoom
  | WsSendMessage
  | WsTyping
  | WsAbort
  | WsClearConversation
  | WsChatToolOutput
  | WsChatResume
  | WsTaskStreamStart
  | WsTaskStreamAbort
  | WsPong;

// ============================================================================
// Server → Client
// ============================================================================

export interface WsMessageNew {
  type: "message:new";
  conversationId: string;
  /**
   * How this message streams:
   *   - "chunks" (default): AI SDK UIMessageChunks arrive via `chat:stream:frame`
   *     and are assembled client-side (the router / directly-@-mentioned agent).
   *   - "snapshot": full assembled `parts` arrive via `message:updated` (a team
   *     member's stream). Multiple snapshot messages stream concurrently, so
   *     they live in the normal message list rather than the single chunk slot.
   */
  streamMode?: "chunks" | "snapshot";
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

/** 服务端定期发出的心跳 ping 帧。客户端必须立即 pong 回应。
 *  应用层心跳是 RFC 6455 控制帧的兜底,在某些 Edge runtime / 中间代理剥离原生帧时仍能工作。 */
export interface WsPing {
  type: "ping";
}

/**
 * A conversation's transcript was cleared (see WsClearConversation). Every
 * connected client in the room drops its live message state + refetches the
 * (now empty) history. Broadcast to the whole room so all viewers stay in sync.
 */
export interface WsChatCleared {
  type: "chat:cleared";
  conversationId: string;
}

/**
 * Task lifecycle 事件 —— user-scoped 推送(走 wsHub.sendToUser),
 * 不依赖 client 显式订阅 room。客户端 AppNotificationListener 直接基于 `kind` 触发反应,
 * 不做 prev/current diff。
 *
 * 服务端推送时机:
 * - `created`   ← routes/tasks.ts(POST /api/tasks)、schedule-wiring.ts new_task 路径
 * - `completed` ← orchestrator.finalizeExecution(自然结束,无 HITL / 无中断 / 无错)
 * - `hitl`      ← 同上(末尾出现 input-available 工具调用)
 * - `aborted`   ← orchestrator.abort + finalizeExecution(isAborted=true)
 * - `errored`   ← orchestrator.finalizeExecution(metadata.finishReason="error")
 *
 * 命名约定:与项目已有的 `task:stream:*` / `chat:stream:*` 同模式 —— `{domain}:{subkind}`。
 * 未来如有 schedule / credit 通知,新增 `WsScheduleEvent` / `WsCreditEvent` 平行存在。
 */
export interface WsTaskEvent {
  type: "task:event";
  taskId: string;
  kind: "created" | "completed" | "hitl" | "aborted" | "errored";
  /** AI SDK finishReason(stop / tool-calls / length / abort / error 等)。
   *  仅在 completed / aborted / errored 携带。 */
  finishReason?: string;
  /** 错误描述,仅在 errored 携带。 */
  errorMessage?: string;
}

/**
 * Team member stream snapshot —— latest ASSEMBLED UIMessagePart[] for one
 * member's ToolLoopAgent stream, routed by memberId. Frontend replaces
 * `teamStore.memberParts[memberId]` with this each time, no chunk assembly.
 *
 * Decoupled from Lead's SSE: members keep emitting after Lead's chat turn
 * ends. Broadcast on the chat conversation's room (convId = team.taskId
 * for chat-spawned teams).
 *
 * `parts` is the fully-assembled UIMessagePart[] (same shape as
 * chat_message.parts and team_member_message.parts). Backend uses
 * readUIMessageStream to assemble chunks before broadcasting, so the
 * frontend gets self-contained snapshots — every WS message is a complete
 * state replacement.
 *
 * Bandwidth note: O(N²) for an N-step stream since each broadcast carries
 * the full history. Acceptable for team panels (short messages, low rate).
 * For high-frequency / long-message scenarios revisit with a delta protocol.
 */
export interface WsTeamMemberPart {
  type: "team:member-part";
  teamId: string;
  memberId: string;
  parts: unknown[];
}

/**
 * Team state-change broadcast —— fired from coordinator's emitChange so the
 * frontend store can mirror PG transitions without waiting for the LLM to
 * call team_status. Without this channel, task / member.status in the store
 * drifts: Lead's `team_status` is rate-limited (per-run cap) and the WS
 * member-part stream only updates `memberParts`, not task/member rows.
 *
 * Frontend routes each `kind` to the matching teamStore action:
 *   task_completed / task_failed / task_canceled / task_claimed / task_created → updateTask
 *   member_status_changed                                                       → updateMember
 *   team_dissolved                                                              → updateTeam
 *   message_sent                                                                → pendingMessages bump
 */
export interface WsTeamStateUpdate {
  type: "team:state-update";
  teamId: string;
  kind: TeamChangeType;
  /** Task id for task_* kinds. */
  taskId?: string;
  /** Member id for member_status_changed; also the new assignee for task_claimed. */
  memberId?: string;
  /** New status — task status for task_*, member status for member_status_changed. */
  status?: string;
  /** Result summary for task_completed. */
  resultSummary?: string;
  artifactPaths?: string[];
  completedAt?: number;
  /** Failure reason for task_failed. */
  failureReason?: string;
  /** Current task revision for task_* events. */
  revision?: number;
  /** Delta instruction for a revised task. */
  revisionInstruction?: string;
  /** Latest physical member run state for member_status_changed. */
  runStatus?: TeamMemberRunStatus;
  runId?: string;
  /** Cumulative token usage for the member, sent on `member_status_changed`
   *  (a run just finalized, so tokens are known). Lets the roster show live
   *  per-member token totals without a snapshot re-fetch. */
  totalTokens?: number;
  /** Cumulative model step count for the member, sent alongside totalTokens. */
  stepCount?: number;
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
  | WsChatStreamError
  | WsTaskEvent
  | WsTeamMemberPart
  | WsTeamStateUpdate
  | WsChatCleared
  | WsPing;
