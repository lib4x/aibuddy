import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { DataPartEvent, type DataParts } from "@zapvol/common";

import { useTaskUIActions, type AgentStatus } from "@/stores/task-ui-store";

/**
 * Handles lifecycle events for a streaming task.
 *
 * - onFinish: clears agent status, invalidates queries
 * - onError: clears agent status
 * - onData: processes custom data-part events (AGENT_STATE, TITLE_UPDATED)
 */
export function useTaskEvents(taskId: string) {
  const { setTaskAgentStatus } = useTaskUIActions();
  const queryClient = useQueryClient();

  const handleFinish = useCallback(() => {
    setTaskAgentStatus(taskId, null);
    void queryClient.invalidateQueries({ queryKey: ["task", "detail", taskId] });
    void queryClient.invalidateQueries({ queryKey: ["task", "messages", taskId] });
    void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
  }, [taskId, setTaskAgentStatus, queryClient]);

  const handleError = useCallback(() => {
    setTaskAgentStatus(taskId, null);
  }, [taskId, setTaskAgentStatus]);

  /**
   * Process a custom data part received via the AI SDK stream.
   * Called from onData callback or data-part event handlers.
   */
  const processDataPart = useCallback(
    (type: string, value: unknown) => {
      switch (type) {
        case DataPartEvent.AGENT_STATE: {
          const state = value as DataParts[typeof DataPartEvent.AGENT_STATE];
          setTaskAgentStatus(taskId, state as AgentStatus);
          break;
        }
        case DataPartEvent.TITLE_UPDATED: {
          void queryClient.invalidateQueries({ queryKey: ["task", "detail", taskId] });
          void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
          break;
        }
        // TOOL_STREAM handled by tool-store in Phase 4
      }
    },
    [taskId, setTaskAgentStatus, queryClient],
  );

  return { handleFinish, handleError, processDataPart };
}
