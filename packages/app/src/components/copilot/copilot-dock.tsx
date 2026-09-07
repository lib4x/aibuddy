"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Loader2, X } from "lucide-react";

import type { MessageData, TaskStreamStatus } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { ChatActionsProvider } from "@/context/chat-actions-context";
import { useTaskMessages } from "@/hooks/queries/use-task";
import { TaskConversation } from "@/pages/task/components/task-conversation";
import { TaskInput } from "@/pages/task/components/task-input";
import { useTaskChat } from "@/pages/task/hooks/use-task-chat";

export interface CopilotDockProps {
  /** The agent task this dock streams. */
  taskId: string;
  /** Dock header title, e.g. "AI 求职教练" / "AI 商机助手". */
  title: string;
  /** Secondary line under the title (the entity being worked on). */
  subtitle?: string;
  /** Leading icon tile content (an emoji or a lucide icon). */
  icon?: ReactNode;
  /** Free-typing composer placeholder. */
  placeholder?: string;
  /** Hide the dock. Does NOT abort the run — the task keeps streaming server-side and resumes on reopen. */
  onClose: () => void;
  /** Fired each time a streaming turn settles (idle) — the opener refetches the data the agent just wrote. */
  onTurnSettled?: () => void;
  /** Reports the dock's streaming state up so openers disable their launch buttons during a turn. */
  onBusyChange?: (busy: boolean) => void;
  /** Whether a mount may auto-start a trailing user turn (see CopilotSession.autoStart). Default true. */
  autoStart?: boolean;
  /** Register (or clear, with null) this task's imperative send handle so the host's `copilot.send()`
   * can push a message in. Called on mount / unmount of the inner chat. */
  registerSend?: (fn: ((text: string) => void) | null) => void;
}

/**
 * Generic right-docked AI copilot panel — the reusable surface for hosting a scenario-backed agent
 * task (job coach, company-intel coach, …) beside a business detail page. Chrome (header + close) is
 * here; the streaming core reuses the task page's own pieces — `useTaskChat` (identical brain),
 * `TaskConversation` (system scroll + stick-to-bottom), `TaskInput minimal` (AgentInput without the
 * capability chrome). History is loaded HERE, then the inner chat is mounted keyed by taskId (see the
 * useTaskChat contract) so the first turn fires.
 */
export function CopilotDock({
  taskId,
  title,
  subtitle,
  icon,
  placeholder,
  onClose,
  onTurnSettled,
  onBusyChange,
  autoStart,
  registerSend,
}: CopilotDockProps) {
  const { data: history } = useTaskMessages(taskId);
  return (
    // Share the page's brand canvas (bg-background = the pinned product-surface grey), NOT a white
    // slab — so the header reads as the brand background and white stays reserved for the composer /
    // tool-card islands, matching the page (grey canvas + white cards) and the normal task view.
    <div className="bg-background flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        {icon ? (
          <span className="bg-primary/10 text-primary grid size-7 shrink-0 place-items-center rounded-sm text-base">
            {icon}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{title}</div>
          {subtitle ? <div className="text-muted-foreground truncate text-xs">{subtitle}</div> : null}
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="close"
          className="text-muted-foreground -mr-1"
        >
          <X className="size-4" />
        </Button>
      </div>

      {history ? (
        <CopilotChat
          key={taskId}
          taskId={taskId}
          history={history}
          placeholder={placeholder}
          onTurnSettled={onTurnSettled}
          onBusyChange={onBusyChange}
          autoStart={autoStart}
          registerSend={registerSend}
        />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        </div>
      )}
    </div>
  );
}

function CopilotChat({
  taskId,
  history,
  placeholder,
  onTurnSettled,
  onBusyChange,
  autoStart,
  registerSend,
}: {
  taskId: string;
  history: { messages: MessageData[]; streamStatus: TaskStreamStatus };
  placeholder?: string;
  onTurnSettled?: () => void;
  onBusyChange?: (busy: boolean) => void;
  autoStart?: boolean;
  registerSend?: (fn: ((text: string) => void) | null) => void;
}) {
  const { messages, status, activityPhase, sendMessage, stop, addToolOutput, addToolApprovalResponse, hitlToolPart } =
    useTaskChat({ taskId, historicMessages: history.messages, streamStatus: history.streamStatus, autoStart });

  const isStreaming = status === "submitted" || status === "streaming";

  // A turn just settled (streaming/submitted → idle) → let the opener refetch the data the agent
  // wrote this turn, so tool-filled sections appear live without waiting for the dock to close.
  const wasStreaming = useRef(false);
  useEffect(() => {
    if (wasStreaming.current && !isStreaming) onTurnSettled?.();
    wasStreaming.current = isStreaming;
  }, [isStreaming, onTurnSettled]);

  // Report streaming state up so openers disable launch buttons during a turn (else re-clicks inject
  // duplicate prompts). Reset to idle on unmount (dock closed) so the buttons re-enable.
  useEffect(() => onBusyChange?.(isStreaming), [isStreaming, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // Expose an imperative send handle so the host's `copilot.send()` pushes a message into THIS task.
  // Registered on mount, cleared on unmount — the host queues a send issued before registration
  // (open() then send() in one tick) and flushes it here. Re-click flooding is stopped upstream:
  // launch buttons are disabled while `busy` (see onBusyChange), so no per-send dedupe is needed.
  useEffect(() => {
    registerSend?.((text) => sendMessage({ text }));
    return () => registerSend?.(null);
  }, [registerSend, sendMessage]);

  return (
    <ChatActionsProvider value={{ sendMessage: (text) => sendMessage({ text }) }}>
      {/* TaskConversation owns its own scroll (ScrollAreaShadow + stick-to-bottom) — render it directly
          as a flex child, never inside a second overflow container. */}
      <TaskConversation
        messages={messages}
        status={status}
        addToolOutput={addToolOutput}
        activityPhase={activityPhase}
        taskId={taskId}
      />
      <div className="shrink-0 px-3 pt-2 pb-3">
        <TaskInput
          minimal
          placeholder={placeholder}
          onSend={sendMessage}
          status={status}
          onStop={stop}
          hitlToolPart={hitlToolPart}
          addToolOutput={addToolOutput}
          addToolApprovalResponse={addToolApprovalResponse}
          activityPhase={activityPhase}
        />
      </div>
    </ChatActionsProvider>
  );
}
