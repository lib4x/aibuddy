import { useCallback, useEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { PlanningMode, UserMetadata } from "@aibuddy/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { AgentThinkingIndicator } from "@/components/message/agent-thinking-indicator";
import { useRouter } from "@/context/router-context";
import { useCreateTask } from "@/hooks/queries/use-task";
import { useTaskUIActions } from "@/stores/task-ui-store";

import { TaskGuidance } from "./components/task-guidance";
import { TaskInput } from "./components/task-input";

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
    async (message?: {
      text: string;
      files?: Array<{ path?: string; filename?: string; mediaType?: string; uploadId?: string }> | FileList | unknown[];
      metadata?: UserMetadata;
      model?: { slug: string; provider: string };
      planningMode?: PlanningMode;
      knowledgeIds?: string[];
      messageId?: string;
    }) => {
      const content = message?.text ?? "";
      const parts: Array<Record<string, unknown>> = [];
      if (content) parts.push({ type: "text" as const, text: content });
      // Build file parts (path-form for sandbox uploads). FileList path goes
      // unused — uploads happen client-side via /api/upload which gives us
      // path + filename + mediaType in the structured array form.
      const files = Array.isArray(message?.files) ? message.files : [];
      for (const f of files as Array<{ path?: string; filename?: string; mediaType?: string; uploadId?: string }>) {
        if (f.path) {
          parts.push({
            type: "file" as const,
            path: f.path,
            filename: f.filename,
            mediaType: f.mediaType,
            // uploadId lets the run-start seed locate the staged bytes to copy
            // into the sandbox; without it the file reference would be dangling.
            ...(f.uploadId && { uploadId: f.uploadId }),
          });
        }
      }
      if (parts.length === 0) return;

      const result = await createTask.mutateAsync({
        message: {
          id: crypto.randomUUID(),
          role: "user",
          parts: parts as never,
          ...(message?.metadata ? { metadata: message.metadata } : {}),
        },
        // Model is a task-level binding, captured once here from the composer.
        ...(message?.model && { modelSlug: message.model.slug, modelProvider: message.model.provider }),
        // Planning mode: task-level binding, captured once at create.
        ...(message?.planningMode && { planningMode: message.planningMode }),
        // Knowledge docs: task-level binding, captured once at create.
        ...(message?.knowledgeIds?.length && { knowledgeIds: message.knowledgeIds }),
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
      {/* Faint graph-paper grid behind the hero — fades out from center via a
          radial mask. Confined below the header bar so the chrome stays clean. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-14 bottom-0 z-0 bg-[linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] opacity-60 [background-size:32px_32px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_35%,black,transparent)] dark:opacity-40"
      />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-10">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center">
          <TaskGuidance onSelect={handleSuggestionSelect} onViewAllSkills={() => navigate("/settings/skills")}>
            <TaskInput onSend={handleSend} status={createTask.isPending ? "submitted" : "ready"} />
          </TaskGuidance>
        </div>
        <div className="text-muted-foreground mt-10 flex items-center justify-center gap-1.5 text-xs">
          <ShieldCheck className="size-3.5" aria-hidden />
          {t("guidance.privacyNote")}
        </div>
      </div>
      {createTask.isPending && (
        <div className="bg-background/60 pointer-events-none absolute inset-0 top-14 z-10 flex items-center justify-center backdrop-blur-sm">
          <AgentThinkingIndicator taskId={null} text={t("agentState.creating_task")} />
        </div>
      )}
    </div>
  );
}
