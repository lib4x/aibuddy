import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { DataPartEvent, extractDataPartEvent, type DataParts } from "@zapvol/common";

import { useTaskUIActions } from "@/stores/task-ui-store";
import { useTeamActions } from "@/stores/team-store";
import type { TeamMemberState, TeamState, TeamTaskState } from "@/stores/team-store";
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
  const { updateTeam, updateMember, updateTask } = useTeamActions();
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
            // Handle team state updates pushed from backend
            if (payload.chunk.kind === "team" && payload.chunk.type === "update") {
              const teamData = payload.chunk.data as {
                teamId: string;
                type: "full" | "member" | "task";
                state?: Partial<TeamState>;
                memberId?: string;
                memberState?: Partial<TeamMemberState>;
                taskId?: string;
                taskState?: Partial<TeamTaskState>;
              };
              if (teamData.type === "full" && teamData.state) {
                updateTeam(teamData.teamId, teamData.state);
              } else if (teamData.type === "member" && teamData.memberId && teamData.memberState) {
                updateMember(teamData.teamId, teamData.memberId, teamData.memberState);
              } else if (teamData.type === "task" && teamData.taskId && teamData.taskState) {
                updateTask(teamData.teamId, teamData.taskId, teamData.taskState);
              }
            }
          }
          break;
        }
      }
    },
    [taskId, setTaskAgentStatus, appendStreamChunk, updateTeam, updateMember, updateTask, queryClient],
  );

  return { handleDataEvent };
}
