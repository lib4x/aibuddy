/**
 * Chat stream hook — manages real-time chat messages via WebSocket.
 *
 * Combines initial history (React Query) with live WS events to provide
 * a unified message list that updates in real-time.
 *
 * Streaming protocol: server emits AI SDK UIMessageChunks via
 * `chat:stream:frame`. Chunks are fed into a `ReadableStream` and consumed
 * by `readUIMessageStream` — the same chunk processor `useChat` uses
 * internally. The reducer just stores the latest parts snapshot it yields,
 * so chunk semantics (id-keyed text tracking, partial JSON for tool input,
 * source / approval / metadata parts) come for free and stay aligned with
 * AI SDK upgrades.
 *
 * Also handles: reconnect gap recovery, sidebar query invalidation.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";

import type { AppMessagePart, ChatMessageItem, WsServerMessage } from "@aibuddy/common";

import { useTeamActions, useTeamStore } from "@/stores/team-store";

import { useWebSocket, useWsMessage, useWsRoom, type WsStatus } from "./use-websocket";

// ============================================================================
// State
// ============================================================================

interface StreamingMessage {
  id: string;
  conversationId: string;
  senderType: "user" | "agent";
  senderId: string | null;
  /** Parts assembled from chat:stream:frame chunks; rendered by MessagePart */
  parts: AppMessagePart[];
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
  | { type: "MESSAGE_NEW"; conversationId: string; message: ChatMessageItem; streamMode?: "chunks" | "snapshot" }
  /** Snapshot from readUIMessageStream — overwrites streaming.parts wholesale. */
  | { type: "STREAM_UPDATE"; messageId: string; parts: AppMessagePart[] }
  /** In-place edit to an existing message (e.g. HITL tool output resolution). */
  | { type: "MESSAGE_UPDATED"; messageId: string; parts: AppMessagePart[] }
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
      const isAgentStreaming = msg.status === "streaming" && msg.senderType === "agent";

      // Chunk-streamed agent message (router / directly-@-mentioned agent):
      // tracked in the single stream slot, fed by chat:stream:frame chunks.
      if (isAgentStreaming && action.streamMode !== "snapshot") {
        return {
          ...state,
          streaming: {
            id: msg.id,
            conversationId: action.conversationId,
            senderType: msg.senderType,
            senderId: msg.senderId,
            parts: [],
            status: "streaming",
            createdAt: msg.createdAt,
          },
        };
      }

      // Everything else — completed messages (e.g. user) AND snapshot-streamed
      // team members — lives in the normal list. Members stream concurrently
      // and update in place via message:updated, so they can't share the single
      // chunk slot. Dedupe by id (a resent placeholder must not double-insert).
      if (state.liveMessages.some((m) => m.id === msg.id)) return state;
      return {
        ...state,
        liveMessages: [...state.liveMessages, msg],
      };
    }

    case "STREAM_UPDATE": {
      if (!state.streaming || state.streaming.id !== action.messageId) return state;
      return {
        ...state,
        streaming: { ...state.streaming, parts: action.parts },
      };
    }

    case "MESSAGE_UPDATED": {
      // Apply to streaming entry if it matches (rare — most updates target
      // already-finalized messages); otherwise patch in liveMessages.
      if (state.streaming?.id === action.messageId) {
        return {
          ...state,
          streaming: { ...state.streaming, parts: action.parts },
        };
      }
      const idx = state.liveMessages.findIndex((m) => m.id === action.messageId);
      if (idx === -1) return state;
      const next = state.liveMessages.slice();
      next[idx] = { ...next[idx], parts: action.parts as unknown[] };
      return { ...state, liveMessages: next };
    }

    case "MESSAGE_DONE": {
      // Snapshot-streamed member message already lives in liveMessages — finalize
      // it in place (preserve its sender identity + createdAt). Must NOT touch the
      // chunk-stream slot: a member finishing while the router still streams would
      // otherwise clear the router's stream.
      const existingIdx = state.liveMessages.findIndex((m) => m.id === action.messageId);
      if (existingIdx !== -1) {
        const next = state.liveMessages.slice();
        next[existingIdx] = { ...next[existingIdx], parts: action.parts, status: action.status };
        return { ...state, liveMessages: next };
      }

      // Chunk-streamed message — move the stream slot to the live list. Server's
      // `parts` is authoritative (assembled by onFinish); prefer it over the
      // chunk-assembled streaming.parts in case they diverged. Only clear the
      // slot when it's THIS message (concurrent member dones must leave it).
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
        streaming: state.streaming?.id === action.messageId ? null : state.streaming,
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
      // If there's an active streaming message, finalize it with error status,
      // preserving whatever parts we accumulated before the error.
      if (!state.streaming) return state;
      const errorMessage: ChatMessageItem = {
        id: state.streaming.id,
        conversationId: action.conversationId,
        senderType: state.streaming.senderType,
        senderId: state.streaming.senderId,
        parts: state.streaming.parts,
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
  // Team store sinks for the team:* WS cases below — mirror backend
  // transitions independently of team_status invocations.
  const { replaceMemberParts, updateTask, updateMember, updateTeam } = useTeamActions();

  // Stream session ref — holds the ReadableStream controller for the active
  // agent-streaming message. WS chat:stream:frame chunks get enqueued here;
  // a consumer effect runs `readUIMessageStream` over the readable end and
  // dispatches STREAM_UPDATE for each yielded message snapshot.
  const streamSessionRef = useRef<{
    messageId: string;
    controller: ReadableStreamDefaultController<UIMessageChunk>;
  } | null>(null);

  /** Cleanup the active stream session: closes the readable + clears ref. */
  const closeStream = useCallback(() => {
    const session = streamSessionRef.current;
    if (!session) return;
    try {
      session.controller.close();
    } catch {
      // Already closed — ignore
    }
    streamSessionRef.current = null;
  }, []);

  /** Start a new stream session for an agent message. */
  const startStream = useCallback(
    (messageId: string) => {
      // Defensive cleanup: if a previous session leaked (shouldn't happen with
      // server enforcing single active stream per conversation), close it.
      closeStream();

      let captured: ReadableStreamDefaultController<UIMessageChunk> | null = null;
      const stream = new ReadableStream<UIMessageChunk>({
        start(c) {
          captured = c;
        },
      });
      if (!captured) return; // ReadableStream contract guarantees start runs synchronously
      streamSessionRef.current = { messageId, controller: captured };

      // Spawn AI SDK's official stream consumer. Each yield is a UIMessage
      // snapshot — `parts` reflects the latest chunk-applied state, derived
      // by the same code `useChat` uses internally (id-keyed text/reasoning
      // tracking, partial JSON for tool input, source/approval/metadata
      // handling — all delegated, zero divergence).
      void (async () => {
        const seed: UIMessage = { id: messageId, role: "assistant", parts: [] };
        try {
          for await (const updated of readUIMessageStream({
            stream,
            message: seed,
            onError: (err) => {
              // Logged but not fatal — MESSAGE_DONE / chat:stream:error will
              // finalize the streaming entry separately.
              // eslint-disable-next-line no-console
              console.warn("[chat-stream] readUIMessageStream error", err);
            },
          })) {
            // If the session was replaced (conv switch / new stream), ignore
            // late yields from the old consumer.
            if (streamSessionRef.current?.messageId !== messageId) return;
            dispatch({
              type: "STREAM_UPDATE",
              messageId,
              parts: updated.parts as AppMessagePart[],
            });
          }
        } catch {
          // Consumer terminated (stream errored or aborted) — silently exit.
        }
      })();
    },
    [closeStream],
  );

  // Join/leave room
  useWsRoom(conversationId);

  // Cleanup any active stream when the conversation switches or the hook
  // unmounts. Pending chunks for the old conv would otherwise pollute the
  // new conversation's streaming entry.
  useEffect(() => {
    return () => {
      closeStream();
    };
  }, [conversationId, closeStream]);

  // Reconnect gap recovery: when WS reconnects, refetch messages to fill gaps
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = wsStatus;

    // Transition from disconnected/error → connected = reconnect
    if (wsStatus === "connected" && (prev === "disconnected" || prev === "error") && conversationId) {
      // Tear down any half-open stream session (its chunks won't ever finish)
      closeStream();
      // Clear live messages (will be re-fetched from server)
      dispatch({ type: "RESET" });
      // Invalidate message history to refetch from server
      void queryClient.invalidateQueries({ queryKey: ["chat", "messages", conversationId] });
    }
  }, [wsStatus, conversationId, queryClient, closeStream]);

  // Handle incoming WS messages
  useWsMessage(
    useCallback(
      (msg: WsServerMessage) => {
        if (!conversationId) return;

        // Only handle messages for our conversation
        if ("conversationId" in msg && msg.conversationId !== conversationId) return;

        switch (msg.type) {
          case "message:new": {
            const isAgentStreaming = msg.message.status === "streaming" && msg.message.senderType === "agent";
            // Snapshot-streamed messages (team members) update via message:updated,
            // not the chunk session — only chunk-mode opens a stream session.
            if (isAgentStreaming && msg.streamMode !== "snapshot") {
              // Open a stream session BEFORE the reducer dispatch so any
              // immediately-following chat:stream:frame finds the session.
              startStream(msg.message.id);
            }
            dispatch({
              type: "MESSAGE_NEW",
              conversationId: msg.conversationId,
              streamMode: msg.streamMode,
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
          }

          case "chat:stream:frame": {
            const session = streamSessionRef.current;
            if (!session || session.messageId !== msg.messageId) {
              // Frame for a different / stale session — drop. Could log if
              // frequent (signal of server-client desync).
              break;
            }
            try {
              session.controller.enqueue(msg.frame as UIMessageChunk);
            } catch {
              // Stream already closed — drop chunk.
            }
            break;
          }

          case "chat:stream:end":
            // Normal end of stream: close the readable so readUIMessageStream
            // exits its loop. MESSAGE_DONE follows shortly with authoritative
            // parts to finalize the streaming entry into liveMessages.
            if (streamSessionRef.current?.messageId === msg.messageId) {
              closeStream();
            }
            break;

          case "chat:stream:error":
            // Stream-level error: tear down the consumer + finalize the
            // streaming entry as error. message:done with status="error" may
            // follow from the server but we don't wait — UI exits streaming
            // state immediately.
            if (streamSessionRef.current?.messageId === msg.messageId) {
              closeStream();
            }
            dispatch({ type: "ERROR", conversationId: msg.conversationId });
            break;

          case "message:done":
            // Server's authoritative finalization. Close any stream session
            // (chat:stream:end may have already done so) and dispatch with
            // the canonical parts from server's onFinish callback.
            if (streamSessionRef.current?.messageId === msg.messageId) {
              closeStream();
            }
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

          case "message:updated":
            // In-place edit to an existing message (HITL tool resolved, etc.)
            dispatch({
              type: "MESSAGE_UPDATED",
              messageId: msg.messageId,
              parts: msg.parts as AppMessagePart[],
            });
            break;

          case "chat:cleared":
            // Transcript wiped server-side (own or another viewer's clear). Tear
            // down any half-open stream, drop live state, and refetch the now-empty
            // history + sidebar preview. Mirrors the reconnect-recovery reset.
            closeStream();
            dispatch({ type: "RESET" });
            void queryClient.invalidateQueries({ queryKey: ["chat", "messages", conversationId] });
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

          case "team:member-part":
            // Live per-member snapshot from a team member's stream. Backend
            // ran readUIMessageStream → broadcast latest assembled parts on
            // every yield, so the payload is a complete state replacement
            // (no chunk assembly needed here). TeamPanel re-renders the
            // affected member's feed in real time. No-op if the team isn't
            // in store yet (e.g. parts arrive before team_create card mounts).
            replaceMemberParts(msg.teamId, msg.memberId, msg.parts);
            break;

          case "team:state-update": {
            // PG state transition (task/member/team) → mirror into the store.
            // This is the realtime sync channel that fills the gap between
            // team_status calls (rate-limited per Coordinator's per-run cap), so
            // task/member status in the panel reflects DB without waiting.
            const {
              teamId,
              kind,
              taskId,
              memberId,
              status,
              resultSummary,
              artifactPaths,
              completedAt,
              failureReason,
              revision,
              revisionInstruction,
              runStatus,
              runId,
              totalTokens,
              stepCount,
            } = msg;
            switch (kind) {
              case "task_created":
              case "task_claimed":
              case "task_completed":
              case "task_revised":
              case "task_failed":
              case "task_cancelled":
                if (taskId && status) {
                  const currentTask = useTeamStore.getState().teams[teamId]?.tasks.find((task) => task.id === taskId);
                  const deliveries =
                    kind === "task_completed" && typeof revision === "number" && resultSummary
                      ? [
                          ...(currentTask?.deliveries ?? []).filter((delivery) => delivery.revision !== revision),
                          {
                            revision,
                            instruction: revisionInstruction,
                            summary: resultSummary,
                            artifactPaths: artifactPaths ?? [],
                            completedAt: completedAt ?? Date.now(),
                          },
                        ].sort((a, b) => a.revision - b.revision)
                      : currentTask?.deliveries;
                  updateTask(teamId, taskId, {
                    status: status as Parameters<typeof updateTask>[2]["status"],
                    ...(memberId && { assignedTo: memberId }),
                    ...(resultSummary && { resultSummary }),
                    ...(failureReason && { failureReason }),
                    ...(typeof revision === "number" && { revision }),
                    ...(revisionInstruction && { revisionInstruction }),
                    ...(deliveries && { deliveries }),
                  });
                }
                break;
              case "member_status_changed":
                if (memberId && status) {
                  updateMember(teamId, memberId, {
                    status: status as Parameters<typeof updateMember>[2]["status"],
                    ...(typeof totalTokens === "number" && { totalTokens }),
                    ...(typeof stepCount === "number" && { stepCount }),
                    ...(runStatus && { latestRunStatus: runStatus }),
                    ...(runId && { latestRunId: runId }),
                  });
                }
                break;
              case "team_dissolved":
                updateTeam(teamId, { status: "completed" });
                break;
              case "message_sent":
                // Frontend tracks this via pendingMessages snapshot from
                // team_status; no per-message counter here yet. Could be added
                // by incrementing a numeric in store.
                break;
            }
            break;
          }

          case "error":
            // Conversation-level action error (e.g. a send that couldn't start).
            // A running stream reports its OWN failures via `chat:stream:error`
            // (which finalizes the exact message), so a generic error frame must
            // NEVER finalize the currently-streaming message — doing so used to
            // interrupt a healthy in-flight response when an unrelated send was
            // rejected. Nothing to tear down here.
            break;
        }
      },
      [conversationId, queryClient, startStream, closeStream, replaceMemberParts, updateTask, updateMember, updateTeam],
    ),
  );

  // Actions
  const sendMessage = useCallback(
    (
      content: string,
      agentId?: string,
      files?: Array<{ path: string; filename?: string; mediaType?: string; uploadId?: string }>,
    ) => {
      if (!conversationId) return;
      send({
        type: "send_message",
        conversationId,
        content,
        agentId,
        files,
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

  const clearConversation = useCallback(() => {
    if (!conversationId) return;
    send({ type: "chat:clear", conversationId });
  }, [conversationId, send]);

  /**
   * Submit a structured tool output for a pending HITL tool call (e.g.
   * `ask_user_question` form). Server will emit `message:updated` to
   * resolve the tool part and start a fresh agent round with the answer
   * in history.
   */
  const addToolOutput = useCallback(
    (messageId: string, toolCallId: string, output: unknown) => {
      if (!conversationId) return;
      send({
        type: "chat:tool:output",
        conversationId,
        messageId,
        toolCallId,
        output,
      });
    },
    [conversationId, send],
  );

  // Build the streaming message as a ChatMessageItem for the message list.
  // Parts already match AppMessagePart (assembled from chunks); MessagePart
  // renders text/tool/reasoning natively without further conversion.
  const streamingAsMessage: ChatMessageItem | null = useMemo(() => {
    if (!state.streaming) return null;
    return {
      id: state.streaming.id,
      conversationId: state.streaming.conversationId,
      senderType: state.streaming.senderType,
      senderId: state.streaming.senderId,
      parts: state.streaming.parts,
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
    /** Clear the conversation transcript (keeps the conversation + members) */
    clearConversation,
    /** HITL: submit tool output (e.g. ask_user_question form) */
    addToolOutput,
  };
}
