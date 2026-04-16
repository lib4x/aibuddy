"use client";

import { useEffect } from "react";
import { CheckCircle, ListPlus, MessageSquare, Square, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type {
  ClaimTaskOutput,
  CompleteTeamTaskOutput,
  CreateTeamTaskInput,
  CreateTeamTaskOutput,
  DissolveTeamOutput,
  SendTeamMessageOutput,
} from "@zapvol/common/tools/team.tool";

import { cn } from "@/lib/utils";
import { useTeamActions } from "@/stores/team-store";

// ── Shared inline wrapper ──

function InlineRow({
  icon,
  iconColor,
  children,
}: {
  icon: React.ReactNode;
  iconColor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5 py-0.5 text-xs">
      <span className={cn("shrink-0", iconColor ?? "text-muted-foreground")}>{icon}</span>
      <span className="text-foreground min-w-0 truncate">{children}</span>
    </div>
  );
}

// ── create_team_task ──

export function CreateTeamTaskInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as CreateTeamTaskOutput | undefined;
  const input = part.input as CreateTeamTaskInput | undefined;
  const title = output?.title ?? input?.title ?? "task";

  const { addTask } = useTeamActions();
  useEffect(() => {
    if (!output || !input?.teamId) return;
    addTask(input.teamId, {
      id: output.taskId,
      title: output.title,
      status: output.status as "pending" | "blocked" | "claimable",
    });
  }, [output?.taskId, input?.teamId, addTask]);

  return (
    <InlineRow icon={<ListPlus className="size-3" />} iconColor="text-primary">
      {t("createdTask", { title })}
      {output?.status && <span className="text-muted-foreground ml-1">({t(output.status as "claimable")})</span>}
    </InlineRow>
  );
}

// ── send_team_message ──

export function SendTeamMessageInline({ part }: ToolInlineComponentProps) {
  const input = part.input as { to?: string; content?: string } | undefined;
  const output = part.output as SendTeamMessageOutput | undefined;
  const to = input?.to ?? "member";
  const content = input?.content ?? "";
  const preview = content.length > 60 ? content.slice(0, 57) + "..." : content;

  return (
    <InlineRow icon={<MessageSquare className="size-3" />} iconColor="text-blue-500">
      <span className="font-mono text-[10px]">{to === "broadcast" ? "all" : to.slice(0, 8)}</span>
      {output?.delivered && <span className="text-muted-foreground">:</span>}
      <span className="text-muted-foreground ml-0.5 italic">&quot;{preview}&quot;</span>
    </InlineRow>
  );
}

// ── claim_task ──

export function ClaimTaskInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as ClaimTaskOutput | undefined;
  const title = output?.title ?? "task";

  return (
    <InlineRow icon={<Zap className="size-3" />} iconColor="text-amber-500">
      {t("claimedTask", { title })}
    </InlineRow>
  );
}

// ── complete_team_task ──

export function CompleteTeamTaskInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as CompleteTeamTaskOutput | undefined;
  const title = output?.title ?? "task";

  return (
    <InlineRow icon={<CheckCircle className="size-3" />} iconColor="text-emerald-500">
      {t("completedTask", { title })}
    </InlineRow>
  );
}

// ── dissolve_team ──

export function DissolveTeamInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as { teamId?: string } | undefined;
  const output = part.output as DissolveTeamOutput | undefined;

  const { dissolveTeam } = useTeamActions();
  useEffect(() => {
    const teamId = output?.teamId ?? input?.teamId;
    if (!teamId || part.state !== "output-available") return;
    dissolveTeam(teamId);
  }, [output?.teamId, input?.teamId, part.state, dissolveTeam]);

  return (
    <InlineRow icon={<Square className="size-3" />} iconColor="text-muted-foreground">
      {output?.status === "completed" ? t("teamDissolvedDone") : t("teamDissolved")}
    </InlineRow>
  );
}
