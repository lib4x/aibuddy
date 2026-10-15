import { useCallback, useEffect, useMemo, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport } from "ai";
import { toast } from "sonner";

import type { AppMessage, AppUIMessage, MessageData, TaskStreamStatus } from "@aibuddy/common";
import { buildReconnectToStreamRequest, buildSendMessagesRequest } from "@aibuddy/common/ai/transport";
import { shouldSendAutomatically } from "@aibuddy/common/ai/utils";

import { getAuthToken } from "@/api/auth-token";
import { createWsFetch } from "@/api/ws-fetch-adapter";
import { useTransport } from "@/context/transport-context";
import { useAbortTask } from "@/hooks/queries/use-task";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { useTaskActivityPhase } from "./use-task-activity-phase";
import { useTaskEvents } from "./use-task-events";
import { useTaskMessageParts } from "./use-task-messages";

// ── Pending protection — prevents duplicate sends on page refresh ──
const PENDING_TTL_MS = 3000;
const pendingKey = (taskId: string) => `aibuddy:task_pending_${taskId}`;
function markPending(taskId: string) {
  sessionStorage.setItem(pendingKey(taskId), Date.now().toString());
}
function clearPending(taskId: string) {
  sessionStorage.removeItem(pendingKey(taskId));
}
function isPendingRecent(taskId: string): boolean {
  const ts = sessionStorage.getItem(pendingKey(taskId));
  if (!ts) return false;
  if (Date.now() - parseInt(ts, 10) < PENDING_TTL_MS) return true;
  clearPending(taskId);
  return false;
}

/**
 * server MessageData[] → AppUIMessage[] for useChat's initial messages. Parts pass through as-is
 * (DB stores AI-SDK format). Persisted 👍/👎 is folded into metadata so the message footer can seed
 * its toggle — useChat's live copy carries only id/role/parts/metadata, so top-level `feedback`
 * would otherwise be lost on hydration (client-only; never round-trips to the server).
 */
function toAibuddyMessages(messages: MessageData[]): AppUIMessage[] {
  return messages.map((msg) => ({
    id: msg.id,
    role: msg.role,
    metadata: msg.feedback != null ? { ...msg.metadata, feedback: msg.feedback } : msg.metadata,
    parts: msg.parts,
  })) as AppUIMessage[];
}

export interface UseTaskChatParams {
  taskId: string;
  /** History already loaded by the caller — see the CONTRACT below. */
  historicMessages: MessageData[];
  streamStatus: TaskStreamStatus;
  /**
   * Whether a mount may AUTO-START/CONTINUE a turn from a trailing user message (the kickoff/resume
   * heuristic). Default true (the full task page resumes on reload). A SECONDARY view (the docked
   * copilot reopening an existing coach task) passes false so it never re-fires a stopped/aborted
   * turn — only a freshly-created task, or an explicit user send, starts one. The assistant
   * tool-result auto-send (mid-turn continuation) is unaffected.
   */
  autoStart?: boolean;
}

/**
 * The ONE place the task streaming brain lives — transport (`/api/tasks/:id/messages`), the useChat
 * wiring (resume / auto-send / pending guard / initial kickoff / data events / completion
 * invalidations), the send-part builder, activity phase, HITL + workspace tool parts, and stop.
 * Every surface that streams a task (the full task page, the docked CopilotDock, …) consumes THIS,
 * so they behave identically instead of drifting into per-copy bugs (a dropped kickoff, no stream).
 *
 * CONTRACT: the caller MUST load the task history first and mount the consuming component once
 * history is in hand, keyed by `taskId`. useChat reads its initial messages ONCE at mount — mounting
 * with an empty list makes `sendAutomaticallyWhen` / the kickoff effect miss a pending first turn,
 * so it never fires (a blank panel). Load-then-mount is not optional.
 */
export function useTaskChat({ taskId, historicMessages, streamStatus, autoStart = true }: UseTaskChatParams) {
  const abortTask = useAbortTask();
  const queryClient = useQueryClient();
  const { handleDataEvent } = useTaskEvents(taskId);
  const { setTaskAgentStatus } = useTaskUIActions();
  const { customFetch } = useTransport();
  const didAutoSendRef = useRef(false);
  const streamStatusRef = useRef(streamStatus);
  streamStatusRef.current = streamStatus;
  const autoStartRef = useRef(autoStart);
  autoStartRef.current = autoStart;

  const initialMessages = useMemo(() => toAibuddyMessages(historicMessages), [historicMessages]);

  // Transport: send messages + reconnect to stream. Default: HTTP POST → SSE. Desktop uses IPC via
  // `customFetch`. Opt-in WS path (VITE_TASK_WS_TRANSPORT=1, web only) streams frames over the
  // shared WebSocket singleton; SSE path stays the default unless explicitly enabled.
  const transport = useMemo(() => {
    const useWs = !customFetch && import.meta.env.VITE_TASK_WS_TRANSPORT === "1";
    // Prod (web): absolute API origin so task streaming hits the API domain, not the
    // Pages origin. Empty in dev → relative + Vite proxy. Desktop routes via customFetch
    // (IPC), which ignores the URL host, so an empty base is fine there too.
    const apiBase = import.meta.env.AIBUDDY_API_URL ?? "";
    return new DefaultChatTransport({
      api: `${apiBase}/api/tasks/${taskId}/messages`,
      credentials: "include",
      headers: (): Record<string, string> => {
        const token = getAuthToken();
        return token ? { Authorization: `Bearer ${token}` } : {};
      },
      fetch: useWs ? createWsFetch() : customFetch,
      prepareSendMessagesRequest: (options) => buildSendMessagesRequest(options),
      prepareReconnectToStreamRequest: () => buildReconnectToStreamRequest({ id: taskId, apiBase }),
    });
  }, [taskId, customFetch]);

  const {
    messages: rawMessages,
    status,
    sendMessage,
    addToolOutput,
    addToolApprovalResponse,
  } = useChat({
    id: taskId,
    transport,
    messages: initialMessages,
    resume: streamStatus === "active",
    sendAutomaticallyWhen: ({ messages: chatMessages }) => {
      if (streamStatusRef.current === "active") return false; // active stream → handled by resume
      if (!shouldSendAutomatically(chatMessages)) return false;
      const lastMsg = chatMessages[chatMessages.length - 1];
      if (lastMsg?.role === "assistant") return true; // tool results: always auto-send (mid-turn continuation)
      // User message: only auto-submit when this view may auto-start (a reopened copilot passes
      // autoStart=false so a stopped/aborted turn is never re-fired). Plus the dupe-on-refresh guard.
      return autoStartRef.current && !isPendingRecent(taskId);
    },
    generateId: () => crypto.randomUUID(),
    onData: handleDataEvent,
    onFinish: async () => {
      clearPending(taskId);
      setTaskAgentStatus(taskId, null);
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", taskId] });
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", taskId] });
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      // Deliverables were recorded server-side during this turn's `complete` calls — refetch so the
      // header count / panel / newest-file preview reflect them.
      void queryClient.invalidateQueries({ queryKey: ["deliverables"] });
    },
    onError: (error) => {
      toast.error(error.message || "An unexpected error occurred");
      clearPending(taskId);
      setTaskAgentStatus(taskId, null);
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", taskId] });
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", taskId] });
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["deliverables"] });
    },
  });

  const messages = rawMessages as AppMessage[];

  // Wrap sendMessage: mark pending before send, build the parts array carrying text + file uploads.
  // Server-side `sanitizeFileParts` reads `{ type: "file", path, filename, mediaType }` — keep exact.
  const handleSendMessage = useCallback(
    (message?: unknown) => {
      markPending(taskId);
      const msg = message as
        | {
            text?: string;
            files?: Array<{ path?: string; filename?: string; mediaType?: string; uploadId?: string }>;
            metadata?: Record<string, unknown>;
          }
        | undefined;

      const parts: Array<Record<string, unknown>> = [];
      if (msg?.text) parts.push({ type: "text" as const, text: msg.text });
      for (const f of msg?.files ?? []) {
        if (f.path) {
          parts.push({
            type: "file" as const,
            path: f.path,
            filename: f.filename,
            mediaType: f.mediaType,
            ...(f.uploadId && { uploadId: f.uploadId }),
          });
        }
      }
      if (parts.length === 0) return;

      sendMessage({
        parts,
        ...(msg?.metadata ? { metadata: msg.metadata } : {}),
      } as Parameters<typeof sendMessage>[0]);
    },
    [taskId, sendMessage],
  );

  const { panelToolParts, panelIndexById, modalToolParts, modalIndexById, hitlToolPart } =
    useTaskMessageParts(messages);
  const isStreaming = status === "submitted" || status === "streaming";
  const activityPhase = useTaskActivityPhase(messages, status);

  // Initial auto-send: `sendAutomaticallyWhen` doesn't fire on Chat init. For a fresh task (last msg
  // is a user kickoff, no active stream) trigger the first send manually — this is what makes the
  // stream actually start.
  useEffect(() => {
    if (didAutoSendRef.current) return;
    if (!autoStart) return; // secondary view (reopened copilot) → never auto-start a trailing user turn
    if (streamStatus === "active") return; // active stream → handled by resume
    if (shouldSendAutomatically(initialMessages) && !isPendingRecent(taskId)) {
      const lastMsg = initialMessages[initialMessages.length - 1];
      if (lastMsg?.role === "user") {
        didAutoSendRef.current = true;
        markPending(taskId);
        sendMessage();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear pending once the stream starts (server has taken over).
  useEffect(() => {
    if (status === "streaming") clearPending(taskId);
  }, [status, taskId]);

  // Refresh on stream transitions as well as HITL enter/exit. A list fetched before
  // the turn starts still has isRunning=false; turn-end notifications cannot fix it
  // while streaming. Depend on status (not only isStreaming) so submitted → streaming
  // refetches after the server has started the turn. Token chunks do not trigger this.
  const isAwaitingInput = Boolean(hitlToolPart);
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
  }, [taskId, status, isAwaitingInput, queryClient]);

  const stop = useCallback(() => {
    void abortTask.mutateAsync(taskId);
  }, [abortTask, taskId]);

  return {
    messages,
    status,
    isStreaming,
    activityPhase,
    /** Send a user message (text + optional file parts). Marks pending, builds parts, streams. */
    sendMessage: handleSendMessage,
    stop,
    addToolOutput,
    addToolApprovalResponse,
    hitlToolPart,
    // Workspace tool parts — the full task page's split panels; other surfaces ignore them.
    panelToolParts,
    panelIndexById,
    modalToolParts,
    modalIndexById,
  };
}
