"use client";

/**
 * team_status — minimal inline component.
 *
 * The actual team dashboard lives in spawn_team's panel (live card).
 * team_status exists for the LLM to read structured data. Its UI presence
 * is intentionally minimal — just an acknowledgment that status was refreshed.
 *
 * Side effect: when output arrives, writes fresh state to teamStateStore,
 * which triggers the spawn_team live card to re-render.
 */
import { useEffect } from "react";
import { CheckCircle, RefreshCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { TeamStatusOutput } from "@zapvol/common/tools/team.tool";

import { useTeamActions, type TeamMemberState, type TeamTaskState } from "@/stores/team-store";

// ── Inline component (shown in chat stream) ──

export function TeamStatusInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as TeamStatusOutput | undefined;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  // Side effect: refresh store with latest data
  const { updateTeam } = useTeamActions();
  useEffect(() => {
    if (!output) return;
    updateTeam(output.teamId, {
      name: output.name,
      status: output.status as "active" | "completed" | "aborted",
      members: output.members.map((m) => ({
        id: m.id,
        name: m.name,
        agentType: m.agentType,
        status: m.status as TeamMemberState["status"],
      })),
      tasks: output.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status as TeamTaskState["status"],
        assignedTo: t.assignedTo,
        resultSummary: t.resultSummary,
      })),
      pendingMessages: output.pendingMessages,
    });
  }, [output?.teamId, output?.status, output?.pendingMessages, updateTeam]);

  if (isLoading) {
    return (
      <div className="flex items-center gap-1.5 py-0.5 text-xs">
        <RefreshCcw className="text-primary size-3 animate-spin" />
        <span className="text-muted-foreground">{t("checkingStatus")}</span>
      </div>
    );
  }

  const tasks = output?.tasks ?? [];
  const completedCount = tasks.filter((t) => t.status === "completed").length;

  return (
    <div className="flex items-center gap-1.5 py-0.5 text-xs">
      <CheckCircle className="size-3 text-emerald-500" />
      <span className="text-muted-foreground">
        {tasks.length > 0
          ? t("statusRefreshedTasks", { completed: completedCount, total: tasks.length })
          : t("statusRefreshed")}
      </span>
    </div>
  );
}

// ── Panel component (redirect to spawn_team — kept for compatibility) ──

export function TeamStatusComponent({ part }: ToolComponentProps<TeamStatusOutput>) {
  // In the new design, the full dashboard is in spawn_team's panel.
  // This panel is a lightweight fallback that shows the same inline content.
  const inlinePart = part as unknown as ToolInlineComponentProps["part"];
  return (
    <div className="p-4">
      <TeamStatusInline part={inlinePart} />
    </div>
  );
}
