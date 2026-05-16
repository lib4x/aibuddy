import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";

import type { UserMetadata } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { AgentThinkingIndicator } from "@/components/message/agent-thinking-indicator";
import { useRouter } from "@/context/router-context";
import { useCreateTask } from "@/hooks/queries/use-task";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { TaskGuidance } from "./components/task-guidance";
import { TaskInputV2 as TaskInput } from "./components/task-input-v2";

export function TaskNewPage() {
  const { navigate } = useRouter();
  const createTask = useCreateTask();
  const { setInputText, setCurrentTaskId } = useTaskUIActions();
  const { t } = useTranslation("task");

  // Treat entering the new-task page as a context switch — unifies behaviour
  // with task-detail navigation (where `setCurrentTaskId` already drops the
  // draft on identity change). Catches "left a draft in /tasks/A, then
  // clicked New Task" as well as direct visits to /new.
  useEffect(() => {
    setCurrentTaskId(null);
  }, [setCurrentTaskId]);

  const handleSend = useCallback(
    async (message?: { text: string; files?: FileList | unknown[]; metadata?: UserMetadata; messageId?: string }) => {
      const content = message?.text ?? "";
      const result = await createTask.mutateAsync({
        message: {
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: content }],
          ...(message?.metadata ? { metadata: message.metadata } : {}),
        },
      });
      navigate(`/tasks/${result.task.id}`);
    },
    [createTask, navigate],
  );

  const handleSuggestionSelect = useCallback(
    (text: string) => {
      setInputText(text);
    },
    [setInputText],
  );

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader />
      <TaskGuidance onSelect={handleSuggestionSelect} />
      {createTask.isPending && (
        <div className="bg-background/60 pointer-events-none absolute inset-0 top-14 z-10 flex items-center justify-center backdrop-blur-sm">
          <AgentThinkingIndicator taskId={null} text={t("agentState.creating_task")} />
        </div>
      )}
      <div className="shrink-0 px-6 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <TaskInput onSend={handleSend} status={createTask.isPending ? "submitted" : "ready"} />
        </div>
      </div>
    </div>
  );
}
