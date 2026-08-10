import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { DataPartEvent, extractDataPartEvent, type DataParts } from "@aibuddy/common";

import { useTaskUIActions } from "@/stores/task-ui-store";
import { useToolActions } from "@/stores/tool-store";

/**
 * Handles data-part events for a streaming task.
 *
 * Only processes onData events — onFinish / onError are handled inline
 * in the page (mirrors myna architecture).
 */
export function useTaskEvents(taskId: string) {
  const { setTaskAgentStatus } = useTaskUIActions();
  const { appendStreamChunk } = useToolActions();
  const queryClient = useQueryClient();

  /**
   * Process custom data-part events received via the AI SDK stream.
   * Passed directly to useChat's onData callback.
   */
  const handleDataEvent = useCallback(
    (data: unknown) => {
      const part = data as { type: string; data?: unknown };
      const eventType = extractDataPartEvent(part);

      switch (eventType) {
        case DataPartEvent.AGENT_STATE: {
          const payload = part.data as DataParts[typeof DataPartEvent.AGENT_STATE] | undefined;
          if (payload) {
            setTaskAgentStatus(taskId, { type: payload.type, text: payload.text });
          } else {
            setTaskAgentStatus(taskId, null);
          }
          break;
        }
        case DataPartEvent.TITLE_UPDATED: {
          const payload = part.data as DataParts[typeof DataPartEvent.TITLE_UPDATED] | undefined;
          if (payload?.taskId && payload?.title) {
            void queryClient.invalidateQueries({ queryKey: ["task", "detail", payload.taskId] });
            void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
          }
          break;
        }
        case DataPartEvent.NOTIFICATION: {
          const payload = part.data as DataParts[typeof DataPartEvent.NOTIFICATION] | undefined;
          if (payload?.message) {
            if (payload.level === "error") toast.error(payload.message);
            else if (payload.level === "warning") toast.warning(payload.message);
            else toast.info(payload.message);
          }
          break;
        }
        case DataPartEvent.TOOL_STREAM: {
          const payload = part.data as DataParts[typeof DataPartEvent.TOOL_STREAM] | undefined;
          if (payload?.toolCallId && payload?.chunk) {
            appendStreamChunk(payload.toolCallId, payload.chunk);
          }
          break;
        }
      }
    },
    [taskId, setTaskAgentStatus, appendStreamChunk, queryClient],
  );

  return { handleDataEvent };
}
