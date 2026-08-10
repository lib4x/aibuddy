import { useCallback, useEffect, useMemo, useRef } from "react";
import { useChat } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import { DefaultChatTransport } from "ai";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type {
  AggregatedUsage,
  AppMessage,
  AppUIMessage,
  AssistantMetadata,
  MessageData,
  PlanningMode,
  TaskStreamStatus,
  ToolComponentProps,
} from "@aibuddy/common";
import { buildReconnectToStreamRequest, buildSendMessagesRequest } from "@aibuddy/common/ai/transport";
import { shouldSendAutomatically } from "@aibuddy/common/ai/utils";

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { getAuthToken } from "@/api/auth-token";
import { createWsFetch } from "@/api/ws-fetch-adapter";
import { useTransport } from "@/context/transport-context";
import { useAbortTask, useTask, useTaskMessages, useUpdateTask } from "@/hooks/queries/use-task";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { usePersistedLayout } from "@/hooks/use-persisted-layout";
import { useTaskUIActions } from "@/stores/task-ui-store";
import { useActiveToolCallId, useDeliverablesPanel } from "@/stores/tool-store";
import { DeliverablesPanel } from "@/tools/components/deliverables-panel";

import { TaskConversation } from "./components/task-conversation";
import { TaskHeader, type ScheduleTriggerInfo } from "./components/task-header";
import { TaskInput } from "./components/task-input";
import { TaskToolModal } from "./components/task-tool-modal";
import { TaskToolWorkspace } from "./components/task-tool-workspace";
import { useTaskActivityPhase } from "./hooks/use-task-activity-phase";
import { useTaskEvents } from "./hooks/use-task-events";
import { useTaskMessageParts } from "./hooks/use-task-messages";

function UserMsgSkeleton({ width }: { width: string }) {
  return (
    <div className="ml-auto max-w-[95%]">
      <div className="bg-secondary ml-auto w-fit rounded-lg px-4 py-3">
        <Skeleton className="h-4" style={{ width }} />
      </div>
    </div>
  );
}

function AgentMsgSkeleton({ lines }: { lines: string[] }) {
  return (
    <div className="w-full space-y-2">
      {lines.map((w, i) => (
        <Skeleton key={i} className="h-4" style={{ width: w }} />
      ))}
    </div>
  );
}

function TaskDetailSkeleton() {
  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        <Skeleton className="h-5 w-48" />
        <div className="flex-1" />
        <Skeleton className="h-7 w-16" />
      </div>
      <div className="flex-1 overflow-hidden px-6 py-4">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          <UserMsgSkeleton width="220px" />
          <AgentMsgSkeleton lines={["85%", "70%", "60%"]} />
          <UserMsgSkeleton width="176px" />
          <AgentMsgSkeleton lines={["75%", "55%"]} />
        </div>
      </div>
      <div className="shrink-0 px-6 pb-4 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <Skeleton className="h-[72px] w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export interface TaskDetailPageProps {
  id: string;
}

/**
 * Outer shell: fetches task metadata, shows loading/error states,
 * then delegates to TaskDetailContent with key={id} to reset useChat on task switch.
 */
export function TaskDetailPage({ id }: TaskDetailPageProps) {
  const { t } = useTranslation("task");
  const { data: task, isLoading: isTaskLoading } = useTask(id);
  const { data: messagesResult, isLoading: isMessagesLoading } = useTaskMessages(id);
  const { setCurrentTaskId } = useTaskUIActions();

  useEffect(() => {
    setCurrentTaskId(id);
    return () => setCurrentTaskId(null);
  }, [id, setCurrentTaskId]);

  if (isTaskLoading || isMessagesLoading) {
    return <TaskDetailSkeleton />;
  }

  if (!task) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-hidden">
        <p className="text-muted-foreground text-sm">{t("error")}</p>
      </div>
    );
  }

  return (
    <TaskDetailContent
      key={id}
      id={id}
      title={task.title}
      isActive={task.isActive}
      modelSlug={task.modelSlug ?? null}
      planningMode={task.planningMode ?? null}
      knowledgeIds={task.knowledgeIds ?? []}
      historicMessages={messagesResult?.messages ?? []}
      streamStatus={messagesResult?.streamStatus ?? "not_found"}
      scheduleTrigger={readScheduleTrigger(messagesResult?.messages ?? [])}
    />
  );
}

/**
 * Extract the schedule-trigger marker that fire-handler embeds in the first user
 * message metadata. Defensive runtime narrowing — metadata is `Record<string, unknown>`.
 */
function readScheduleTrigger(messages: MessageData[]): ScheduleTriggerInfo | null {
  const first = messages.find((m) => m.role === "user");
  const metadata = first?.metadata;
  if (!metadata || typeof metadata !== "object") return null;
  const ts = (metadata as Record<string, unknown>).triggerSource;
  if (!ts || typeof ts !== "object") return null;
  const t = ts as Record<string, unknown>;
  if (t.kind !== "schedule") return null;
  if (typeof t.scheduleId !== "string" || typeof t.scheduleName !== "string") return null;
  return { scheduleId: t.scheduleId, scheduleName: t.scheduleName };
}

// ============================================================================
// Pending protection — prevents duplicate sends on page refresh
// ============================================================================

const PENDING_TTL_MS = 3000;

function getPendingKey(taskId: string) {
  return `aibuddy:task_pending_${taskId}`;
}

function markPending(taskId: string) {
  sessionStorage.setItem(getPendingKey(taskId), Date.now().toString());
}

function clearPending(taskId: string) {
  sessionStorage.removeItem(getPendingKey(taskId));
}

function isPendingRecent(taskId: string): boolean {
  const ts = sessionStorage.getItem(getPendingKey(taskId));
  if (!ts) return false;
  const elapsed = Date.now() - parseInt(ts, 10);
  if (elapsed < PENDING_TTL_MS) return true;
  clearPending(taskId);
  return false;
}

// ============================================================================
// Inner content — owns useChat instance, re-created on task switch via key={}
// ============================================================================

interface TaskDetailContentProps {
  id: string;
  title: string | null;
  isActive: boolean;
  /** Model the task is locked to (null for legacy tasks created before the field). */
  modelSlug: string | null;
  /** Planning mode the task is locked to (null for legacy tasks). */
  planningMode: PlanningMode | null;
  /** Knowledge docs the task is bound to (empty array = none; still locked/read-only). */
  knowledgeIds: string[];
  historicMessages: MessageData[];
  streamStatus: TaskStreamStatus;
  scheduleTrigger: ScheduleTriggerInfo | null;
}

function TaskDetailContent({
  id,
  title,
  isActive,
  modelSlug,
  planningMode,
  knowledgeIds,
  historicMessages,
  streamStatus,
  scheduleTrigger,
}: TaskDetailContentProps) {
  const { t } = useTranslation("task");
  const abortTask = useAbortTask();
  const queryClient = useQueryClient();
  const { handleDataEvent } = useTaskEvents(id);
  const { setTaskAgentStatus } = useTaskUIActions();
  const didAutoSendRef = useRef(false);
  const streamStatusRef = useRef(streamStatus);
  streamStatusRef.current = streamStatus;
  const { customFetch } = useTransport();

  const initialMessages = useMemo(() => toAibuddyMessages(historicMessages), [historicMessages]);

  // Transport: send messages + reconnect to stream.
  // Default path: HTTP POST → SSE response. Desktop uses IPC via `customFetch`.
  // Opt-in WS path (VITE_TASK_WS_TRANSPORT=1, web only): `createWsFetch` intercepts
  // the POST and streams frames over the shared WebSocket singleton. SSE path is
  // unchanged; the WS path stays off unless explicitly enabled.
  const transport = useMemo(() => {
    const useWs = !customFetch && import.meta.env.VITE_TASK_WS_TRANSPORT === "1";
    return new DefaultChatTransport({
      api: `/api/tasks/${id}/messages`,
      credentials: "include",
      headers: (): Record<string, string> => {
        const token = getAuthToken();
        return token ? { Authorization: `Bearer ${token}` } : {};
      },
      fetch: useWs ? createWsFetch() : customFetch,
      prepareSendMessagesRequest: (options) => {
        return buildSendMessagesRequest(options);
      },
      prepareReconnectToStreamRequest: (options) => {
        return buildReconnectToStreamRequest(options);
      },
    });
  }, [id, customFetch]);

  // useChat: messages from initialMessages, resume by streamStatus, sendAutomaticallyWhen for auto-send
  const {
    messages: rawMessages,
    status,
    sendMessage,
    addToolOutput,
    addToolApprovalResponse,
  } = useChat({
    id,
    transport,
    messages: initialMessages,
    resume: streamStatus === "active",
    sendAutomaticallyWhen: ({ messages: chatMessages }) => {
      // Active stream should be handled by resume, not auto-send
      if (streamStatusRef.current === "active") return false;

      if (!shouldSendAutomatically(chatMessages)) return false;

      // Tool results: always allow auto-send
      const lastMsg = chatMessages[chatMessages.length - 1];
      if (lastMsg?.role === "assistant") return true;

      // User messages: check pending guard (prevent duplicate on refresh)
      return !isPendingRecent(id);
    },
    generateId: () => crypto.randomUUID(),
    onData: handleDataEvent,
    onFinish: async () => {
      clearPending(id);
      setTaskAgentStatus(id, null);
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      // Deliverables were recorded server-side during this turn's `complete` calls —
      // refetch so the header count / panel / newest-file preview reflect them.
      void queryClient.invalidateQueries({ queryKey: ["deliverables"] });
    },
    onError: (error) => {
      toast.error(error.message || "An unexpected error occurred");
      clearPending(id);
      setTaskAgentStatus(id, null);
      // Refresh task data so error state (persisted by server onError) is reflected
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["deliverables"] });
    },
  });

  // UIMessage → AppMessage (metadata 已按 role 区分)
  const messages = rawMessages as AppMessage[];

  // 任务级 usage：把每条 assistant message 的 totalUsage 横向累加。
  // 流式中部分消息没有 totalUsage（要等 onFinish），这些自然跳过；当至少
  // 有一条完成时返回聚合结果，否则 undefined（让 header 显示空态）。
  // Token usage: take whichever source has the higher total — the live useChat aggregate
  // (fresh, but the completion's `finish` metadata frame is sometimes dropped mid-stream) vs
  // the persisted messages (`historicMessages` refetches on onFinish invalidation → reliable
  // on completion). Max is correct for a monotonic cumulative counter and self-heals a dropped
  // live frame without waiting for a manual refresh.
  const taskUsage = useMemo<AggregatedUsage | undefined>(
    () => mergeMaxUsage(aggregateAssistantUsage(messages), aggregateMessageDataUsage(historicMessages)),
    [messages, historicMessages],
  );

  // Wrap sendMessage: mark pending before send, build parts array carrying
  // both text and file uploads. Server-side `sanitizeFileParts` reads
  // `{ type: "file", path, filename, mediaType }` shape — keep it exact.
  const handleSendMessage = useCallback(
    (message?: unknown) => {
      markPending(id);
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
            // uploadId lets the run-start seed locate the staged bytes.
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
    [id, sendMessage],
  );

  const { panelToolParts, panelIndexById, modalToolParts, modalIndexById, hitlToolPart } =
    useTaskMessageParts(messages);
  const isStreaming = status === "submitted" || status === "streaming";
  const activityPhase = useTaskActivityPhase(messages, status);

  // 同步浏览器标签:仅承担"这个 tab 是哪个任务"的上下文,不编码状态。
  // 状态信号已由对话区指示 / sidebar 徽章 / toast 各自承担,title 不重复表达。
  const titleText = title?.trim() || t("untitled");
  useDocumentTitle(`${titleText} — Aibuddy`);

  // Initial auto-send: sendAutomaticallyWhen doesn't trigger on Chat init.
  // For new tasks (last msg is user, no active stream), manually trigger first send.
  useEffect(() => {
    if (didAutoSendRef.current) return;
    if (streamStatus === "active") return; // Active stream → handled by resume
    if (shouldSendAutomatically(initialMessages) && !isPendingRecent(id)) {
      const lastMsg = initialMessages[initialMessages.length - 1];
      if (lastMsg?.role === "user") {
        didAutoSendRef.current = true;
        markPending(id);
        sendMessage();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clear pending when stream starts (server has taken over)
  useEffect(() => {
    if (status === "streaming") {
      clearPending(id);
    }
  }, [status, id]);

  // 当前任务进入/退出 HITL 等待态时刷新侧边栏列表 ——
  // 服务端在 finalizeTurn / updateToolInvocations 已写好 awaitingUserInputAt;
  // 这里只触发客户端的 task list 重取,让"等待回复"徽章实时跟上。
  const isAwaitingInput = !!hitlToolPart;
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
  }, [isAwaitingInput, queryClient]);

  const handleStop = useCallback(() => {
    void abortTask.mutateAsync(id);
  }, [abortTask, id]);

  // Knowledge is an editable resource on an existing task: toggling persists the new
  // set to task.knowledge_ids, which the NEXT message's run reads (never rewrites
  // past turns). Model / approval / planning stay immutable (locked) by contrast.
  const updateTask = useUpdateTask();
  const handleKnowledgeToggle = useCallback(
    (docId: string) => {
      const next = knowledgeIds.includes(docId) ? knowledgeIds.filter((x) => x !== docId) : [...knowledgeIds, docId];
      void updateTask.mutateAsync({ id, data: { knowledgeIds: next } });
    },
    [knowledgeIds, id, updateTask],
  );

  // Tool panel mount drives the split — when no tool is active the workspace
  // returns null internally; instead of leaving a stranded ResizableHandle next
  // to a 0-px panel, conditionally swap to a single-column layout.
  //
  // activeToolCallId is GLOBAL (tool-store), so it leaks across routes — a
  // tool opened in chat would otherwise paint an empty workspace here. Check
  // panelIndexById to confirm the active id actually belongs to THIS task.
  const activeToolCallId = useActiveToolCallId();
  // Deliverables panel (task-level "成果" view) shares the workspace slot with per-tool
  // detail; belongs to THIS task only (store state is global, like activeToolCallId).
  const deliverablesPanel = useDeliverablesPanel();
  const showDeliverables = deliverablesPanel?.taskId === id;
  const hasWorkspace = showDeliverables || (activeToolCallId !== null && panelIndexById.has(activeToolCallId));
  const { defaultLayout, onLayoutChanged } = usePersistedLayout("task-workspace-layout");

  // Conversation column extracted once so both branches share the same JSX
  // (avoids two-way drift between resizable and single-column layouts).
  const conversation = (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <TaskHeader
        taskId={id}
        title={title}
        isActive={isActive}
        isStreaming={isStreaming}
        usage={taskUsage}
        scheduleTrigger={scheduleTrigger}
      />
      <TaskConversation
        messages={messages}
        status={status}
        addToolOutput={addToolOutput}
        activityPhase={activityPhase}
        taskId={id}
      />
      <div className="shrink-0 px-6 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <TaskInput
            taskId={id}
            lockedModelSlug={modelSlug}
            lockedPlanningMode={planningMode}
            taskKnowledgeIds={knowledgeIds}
            onKnowledgeToggle={handleKnowledgeToggle}
            onSend={handleSendMessage}
            status={status}
            onStop={handleStop}
            hitlToolPart={hitlToolPart}
            addToolOutput={addToolOutput}
            addToolApprovalResponse={addToolApprovalResponse}
            activityPhase={activityPhase}
          />
        </div>
      </div>
      <TaskToolModal toolParts={modalToolParts} toolIndexById={modalIndexById} messages={messages} />
    </div>
  );

  return (
    // ResizablePanelGroup is rendered UNCONDITIONALLY so the conversation
    // panel stays at the same tree position whether the workspace is open
    // or not. Toggling the workspace was previously causing the conversation
    // subtree to remount (parent went from <div> → <ResizablePanel>), which
    // re-fired its mount-time "scroll to bottom" effect and visibly jumped
    // the chat to the bottom. Keep conversation mounted; only the handle +
    // workspace panel mount/unmount when `hasWorkspace` flips.
    //
    // Persistence: usePersistedLayout reads localStorage once at mount and
    // writes back on every layout-settled event. The split ratio is shared
    // across tasks (one key) — switching tasks doesn't reset it.
    <div className="flex min-w-0 flex-1 flex-row overflow-hidden">
      <ResizablePanelGroup orientation="horizontal" defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}>
        {/* v4 quirk: numeric size values are PIXELS. Use "%" suffix strings
            for percentages (so "55" → 55% not 55px). */}
        <ResizablePanel id="conversation" defaultSize={hasWorkspace ? "55%" : "100%"} minSize="30%">
          {conversation}
        </ResizablePanel>
        {hasWorkspace && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="workspace" defaultSize="45%" minSize="25%" maxSize="70%">
              {showDeliverables ? (
                <DeliverablesPanel />
              ) : (
                <TaskToolWorkspace toolParts={panelToolParts} toolIndexById={panelIndexById} messages={messages} />
              )}
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
    </div>
  );
}

// ============================================================================
// Helpers
// ============================================================================

/**
 * Convert server MessageData[] to AppMessage[] for useChat initialMessages.
 *
 * Mirrors myna: parts are passed through as-is — DB stores AI SDK format directly,
 * no conversion needed. useChat + MessagePart handle rendering.
 */
function toAibuddyMessages(messages: MessageData[]): AppUIMessage[] {
  return messages.map((msg) => ({
    id: msg.id,
    role: msg.role,
    // Fold the persisted 👍/👎 into metadata so the message footer can seed its
    // toggle from it — useChat's live message copy carries only id/role/parts/
    // metadata, so top-level MessageData.feedback would otherwise be lost on
    // hydration. Client-only; never round-trips to the server (the stream path
    // sends content, not messages).
    metadata: msg.feedback != null ? { ...msg.metadata, feedback: msg.feedback } : msg.metadata,
    parts: msg.parts,
  })) as unknown as AppUIMessage[];
}

/**
 * Sum every assistant message's `metadata.totalUsage` into a single
 * AggregatedUsage. Returns undefined when no assistant message has produced
 * usage yet (the very first round before onFinish, or pure user-only state).
 */
function aggregateAssistantUsage(messages: AppMessage[]): AggregatedUsage | undefined {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cachedInputTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let hasAny = false;

  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    const usage = (msg.metadata as AssistantMetadata | undefined)?.totalUsage;
    if (!usage) continue;
    hasAny = true;
    inputTokens += usage.inputTokens ?? 0;
    outputTokens += usage.outputTokens ?? 0;
    totalTokens += usage.totalTokens ?? 0;
    cachedInputTokens += usage.inputTokenDetails?.cacheReadTokens ?? 0;
    cacheWriteTokens += usage.inputTokenDetails?.cacheWriteTokens ?? 0;
    reasoningTokens += usage.outputTokenDetails?.reasoningTokens ?? 0;
  }

  return hasAny
    ? { inputTokens, outputTokens, totalTokens, cachedInputTokens, cacheWriteTokens, reasoningTokens }
    : undefined;
}

/**
 * Sum persisted messages' `totalUsage` (shape mirrors AssistantMetadata.totalUsage; the column
 * is typed `unknown`). Source of truth on completion — `historicMessages` refetches on onFinish.
 */
function aggregateMessageDataUsage(messages: MessageData[]): AggregatedUsage | undefined {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let cachedInputTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let hasAny = false;

  for (const msg of messages) {
    const usage = msg.totalUsage as AssistantMetadata["totalUsage"] | undefined;
    if (!usage) continue;
    hasAny = true;
    inputTokens += usage.inputTokens ?? 0;
    outputTokens += usage.outputTokens ?? 0;
    totalTokens += usage.totalTokens ?? 0;
    cachedInputTokens += usage.inputTokenDetails?.cacheReadTokens ?? 0;
    cacheWriteTokens += usage.inputTokenDetails?.cacheWriteTokens ?? 0;
    reasoningTokens += usage.outputTokenDetails?.reasoningTokens ?? 0;
  }

  return hasAny
    ? { inputTokens, outputTokens, totalTokens, cachedInputTokens, cacheWriteTokens, reasoningTokens }
    : undefined;
}

/**
 * Merge two usage snapshots by taking the max of EACH field independently. Usage is a monotonic
 * cumulative counter, so per-field max heals a sub-category (e.g. cacheWrite) that a partially-
 * delivered finish-metadata frame dropped in one source but not the other — picking one record
 * atomically by totalTokens would carry that source's zeroed sub-category into the priced number.
 */
function mergeMaxUsage(a?: AggregatedUsage, b?: AggregatedUsage): AggregatedUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    inputTokens: Math.max(a.inputTokens, b.inputTokens),
    outputTokens: Math.max(a.outputTokens, b.outputTokens),
    totalTokens: Math.max(a.totalTokens, b.totalTokens),
    cachedInputTokens: Math.max(a.cachedInputTokens, b.cachedInputTokens),
    cacheWriteTokens: Math.max(a.cacheWriteTokens, b.cacheWriteTokens),
    reasoningTokens: Math.max(a.reasoningTokens, b.reasoningTokens),
  };
}
