"use client";

/**
 * team_status — pure ack inline component.
 *
 * Per the architecture doc (agent-team.md "Team Card"):
 *   "team_status renders just an ack while silently refreshing the store."
 *
 * The single source of truth for team progress is the spawn_team live card —
 * showing completed/failed counts here would duplicate it and risk drift
 * (the dual member-vs-task state surface created the original "0/3" confusion).
 *
 * Side effect: when output arrives, writes fresh state to teamStateStore,
 * which triggers the spawn_team live card to re-render with full detail.
 */
import { useEffect } from "react";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type { TeamStatusOutput } from "@aibuddy/common/tools/team.tool";

import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { useTeamActions, useTeamStore, type TeamMemberState, type TeamTaskState } from "@/stores/team-store";

// ── Inline component (shown in chat stream) ──

export function TeamStatusInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as TeamStatusOutput | undefined;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  // Side effect: refresh store with latest data (Team Card consumes this).
  //
  // Output shape is member-centric (each member.work nests its current/most-recent
  // task). We flatten to the store's separate members[] + tasks[] for store
  // continuity — UI components were written against that shape, and WS
  // state-update events still arrive per-task.
  const { updateTeam } = useTeamActions();
  useEffect(() => {
    if (!output) return;
    const existingMembers = new Map(
      (useTeamStore.getState().teams[output.teamId]?.members ?? []).map((member) => [member.id, member]),
    );
    updateTeam(output.teamId, {
      name: output.name,
      status: output.status as "active" | "completed" | "aborted",
      members: output.members.map((m) => ({
        id: m.id,
        name: m.name,
        agentType: m.agentType,
        status: m.status as TeamMemberState["status"],
        currentTaskId: m.work?.status === "in_progress" ? m.work.taskId : undefined,
        latestRunStatus: existingMembers.get(m.id)?.latestRunStatus,
        latestRunId: existingMembers.get(m.id)?.latestRunId,
      })),
      tasks: output.members
        .filter((m) => m.work)
        .map((m) => ({
          id: m.work!.taskId,
          title: m.work!.title,
          status: m.work!.status as TeamTaskState["status"],
          revision: m.work!.revision,
          revisionInstruction: m.work!.revisionInstruction,
          assignedTo: m.id,
          resultSummary: m.work!.summary,
          failureReason: m.work!.failureReason,
        })),
      pendingMessages: output.pendingMessages,
    });
  }, [output?.teamId, output?.status, output?.pendingMessages, updateTeam]);

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<Activity className="size-3.5" />}
      iconColor="text-muted-foreground"
      primary={isLoading ? t("checkingStatus") : t("statusRefreshed")}
    />
  );
}
