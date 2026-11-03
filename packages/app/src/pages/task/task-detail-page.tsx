import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type {
  AggregatedUsage,
  AppMessage,
  AssistantMetadata,
  MessageData,
  PlanningMode,
  TaskStreamStatus,
} from "@aibuddy/common";

import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Skeleton } from "@/components/ui/skeleton";
import { ChatActionsProvider } from "@/context/chat-actions-context";
import { useTask, useTaskMessages, useUpdateTask } from "@/hooks/queries/use-task";
import { useDocumentTitle } from "@/hooks/use-document-title";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePersistedLayout } from "@/hooks/use-persisted-layout";
import { useTaskUIActions } from "@/stores/task-ui-store";
import { useActiveToolCallId, useDeliverablesPanel, useToolActions } from "@/stores/tool-store";
import { DeliverablesPanel } from "@/tools/components/deliverables-panel";

import { TaskConversation } from "./components/task-conversation";
import { TaskHeader, type ScheduleTriggerInfo } from "./components/task-header";
import { TaskInput } from "./components/task-input";
import { TaskToolModal } from "./components/task-tool-modal";
import { TaskToolWorkspace } from "./components/task-tool-workspace";
import { useTaskChat } from "./hooks/use-task-chat";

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
      <div className="shrink-0 px-6 pt-2 pb-4">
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
      isPinned={task.isPinned}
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
// Inner content — owns useChat instance, re-created on task switch via key={}
// ============================================================================

interface TaskDetailContentProps {
  id: string;
  title: string | null;
  isActive: boolean;
  isPinned: boolean;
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
  isPinned,
  modelSlug,
  planningMode,
  knowledgeIds,
  historicMessages,
  streamStatus,
  scheduleTrigger,
}: TaskDetailContentProps) {
  const { t } = useTranslation("task");

  // The task streaming brain (transport / useChat / auto-send / kickoff / data events / send-part
  // builder / activity phase / HITL + workspace tool parts / stop) is shared with the CopilotDock —
  // see useTaskChat. This page adds only its own chrome: usage, document title, knowledge, workspace.
  const {
    messages,
    status,
    isStreaming,
    activityPhase,
    sendMessage: handleSendMessage,
    stop: handleStop,
    addToolOutput,
    addToolApprovalResponse,
    hitlToolPart,
    panelToolParts,
    panelIndexById,
    modalToolParts,
    modalIndexById,
  } = useTaskChat({ taskId: id, historicMessages, streamStatus });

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

  // 同步浏览器标签:仅承担"这个 tab 是哪个任务"的上下文,不编码状态。
  // 状态信号已由对话区指示 / sidebar 徽章 / toast 各自承担,title 不重复表达。
  const titleText = title?.trim() || t("untitled");
  useDocumentTitle(`${titleText} — Aibuddy`);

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

  // Mobile: a 45% side panel is unusable at phone width, so the workspace becomes a
  // full-height bottom Drawer overlaid on the (full-width) conversation instead of a
  // resizable split. Same content component, different shell — the split ratio, the
  // openDeliverables store contract, and the panel's own header/close all stay identical.
  const isMobile = useIsMobile();
  const { closeDeliverables, setActiveToolCallId } = useToolActions();
  const closeWorkspace = useCallback(() => {
    if (showDeliverables) closeDeliverables();
    else setActiveToolCallId(null);
  }, [showDeliverables, closeDeliverables, setActiveToolCallId]);

  const workspaceContent = showDeliverables ? (
    <DeliverablesPanel />
  ) : (
    <TaskToolWorkspace toolParts={panelToolParts} toolIndexById={panelIndexById} messages={messages} />
  );

  // Conversation column extracted once so both branches share the same JSX
  // (avoids two-way drift between resizable and single-column layouts).
  // ChatActionsProvider exposes sendMessage so inline `suggest_actions` chips work in the
  // generic task view too (not only the career coach) — tapping a chip starts a new turn.
  const conversation = (
    <ChatActionsProvider value={{ sendMessage: (text) => handleSendMessage({ text }) }}>
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <TaskHeader
          taskId={id}
          title={title}
          isActive={isActive}
          isStreaming={isStreaming}
          usage={taskUsage}
          isPinned={isPinned}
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
    </ChatActionsProvider>
  );

  // Mobile: conversation is full-width; the workspace rides in as a bottom sheet.
  if (isMobile) {
    return (
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {conversation}
        <Drawer open={hasWorkspace} onOpenChange={(open) => !open && closeWorkspace()}>
          {/* ~94svh so it reads as "covers the screen" but still shows the conversation
              peeking behind + leaves a tap-to-dismiss margin; grab handle is built-in.
              svh (small viewport) — NOT vh: the drawer is portaled to <body>, so a `vh`
              height resolves against the LARGE viewport (URL bar retracted). Bottom-anchored,
              its top then lands behind the mobile URL bar, clipping the panel header + close
              "x". svh always fits the visible area regardless of URL-bar state. Also override
              the primitive's default bottom max-h-[80vh] (same variant key so twMerge
              replaces it) or it would clamp the height back to 80vh. */}
          <DrawerContent className="h-[94svh] data-[vaul-drawer-direction=bottom]:max-h-[94svh]">
            <DrawerTitle className="sr-only">{t("workspace.deliverables.title")}</DrawerTitle>
            <div className="min-h-0 flex-1 overflow-hidden">{hasWorkspace ? workspaceContent : null}</div>
          </DrawerContent>
        </Drawer>
      </div>
    );
  }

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
              {workspaceContent}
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
