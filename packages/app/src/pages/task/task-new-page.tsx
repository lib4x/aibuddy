import { useCallback, useEffect } from "react";

import type { UserMetadata } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { useRouter } from "@/context/router-context";
import { useCreateTask } from "@/hooks/queries/use-task";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { TaskGuidance } from "./components/task-guidance";
import { TaskInput } from "./components/task-input";

export function TaskNewPage() {
  const { navigate } = useRouter();
  const createTask = useCreateTask();
  const { setInputText, setCurrentTaskId } = useTaskUIActions();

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
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader />
      <TaskGuidance onSelect={handleSuggestionSelect} />
      <div className="shrink-0 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <TaskInput onSend={handleSend} status={createTask.isPending ? "submitted" : "ready"} />
        </div>
      </div>
    </div>
  );
}
