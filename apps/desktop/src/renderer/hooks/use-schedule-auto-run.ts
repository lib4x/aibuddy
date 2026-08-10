/**
 * Schedule auto-run subscriber — completes the desktop schedule fire loop.
 *
 * Main process schedule fire creates a task and pushes `schedule:auto-run`.
 * This hook listens (mounted once at app root) and dispatches `agent:run`
 * with the same message that was already persisted by taskClient.create —
 * agent-handler's saveReceivedMessage is idempotent by message.id, so
 * re-passing the message doesn't duplicate the row.
 *
 * Side-channel by design: chunks/done/error from this run land on the same
 * `agent:chunk` listeners as user-initiated runs. If the user is viewing a
 * different task at the moment, they'll see no chunks for the schedule run
 * but the result persists and is visible when they navigate to that task.
 */

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

interface ScheduleAutoRunPayload {
  scheduleId: string;
  taskId: string;
  messageId: string;
  prompt: string;
  modelSlug: string | null;
}

export function useScheduleAutoRun(): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    function onAutoRun(payload: ScheduleAutoRunPayload) {
      const message = {
        id: payload.messageId,
        message: {
          id: payload.messageId,
          role: "user" as const,
          parts: [{ type: "text" as const, text: payload.prompt }],
        },
      };

      void window.electron.invoke("agent:run", {
        message,
        chatId: payload.taskId,
        modelId: payload.modelSlug ?? undefined,
      });

      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
    }

    window.electron.on("schedule:auto-run", onAutoRun as (...args: unknown[]) => void);
    return () => {
      window.electron.off("schedule:auto-run", onAutoRun as (...args: unknown[]) => void);
    };
  }, [queryClient]);
}
