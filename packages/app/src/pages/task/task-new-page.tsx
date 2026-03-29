import { useCallback } from "react";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { useRouter } from "@/context/router-context";
import { useCreateTask } from "@/hooks/queries/use-task";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { TaskGuidance } from "./components/task-guidance";
import { TaskInput } from "./components/task-input";

export function TaskNewPage() {
  const { navigate } = useRouter();
  const createTask = useCreateTask();
  const { setInputText } = useTaskUIActions();

  const handleSend = useCallback(
    async (message?: { text: string; files?: FileList | unknown[]; metadata?: unknown; messageId?: string }) => {
      const content = message?.text ?? "";
      const result = await createTask.mutateAsync({
        message: {
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: content }],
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
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader />
      <TaskGuidance onSelect={handleSuggestionSelect} />
      <div className="shrink-0 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <TaskInput onSend={handleSend} status={createTask.isPending ? "submitted" : "ready"} />
        </div>
      </div>
    </Island>
  );
}
