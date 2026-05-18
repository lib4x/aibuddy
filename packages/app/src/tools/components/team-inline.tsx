"use client";

import { useEffect } from "react";
import { CheckCircle, ListPlus, MessageSquare, Square, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type {
  TeamDissolveOutput,
  TeamMailInput,
  TeamTaskClaimOutput,
  TeamTaskCompleteOutput,
  TeamTaskCreateOutput,
  TeamTaskInput,
} from "@zapvol/common/tools/team.tool";

import { truncate } from "@/lib/utils";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { useTeamActions } from "@/stores/team-store";

// ── team_task action=create ──

function TeamTaskCreateInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as TeamTaskCreateOutput | undefined;
  // TeamTaskInput is a flat object with `action: "create" | "claim" | "complete"`
  // (NOT a discriminated union — Extract<...> on a flat type returns `never`).
  // Dispatcher above already gated on action === "create", so cast directly.
  const input = part.input as TeamTaskInput | undefined;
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
    <ToolCompactRow
      part={part}
      icon={<ListPlus className="size-3.5" />}
      primary={t("createdTask", { title })}
      secondary={output?.status ? t(`taskStatus.${output.status}` as const) : undefined}
    />
  );
}

// ── team_task action=claim ──

function TeamTaskClaimInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as TeamTaskClaimOutput | undefined;
  const title = output?.title ?? "task";

  return (
    <ToolCompactRow
      part={part}
      icon={<Zap className="size-3.5" />}
      iconColor="text-amber-500"
      primary={t("claimedTask", { title })}
    />
  );
}

// ── team_task action=complete ──

function TeamTaskCompleteInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const output = part.output as TeamTaskCompleteOutput | undefined;
  const title = output?.title ?? "task";

  return (
    <ToolCompactRow
      part={part}
      icon={<CheckCircle className="size-3.5" />}
      iconColor="text-emerald-500"
      primary={t("completedTask", { title })}
    />
  );
}

// ── team_task (dispatcher) — switches on input.action ──
//
// All 3 write actions (create | claim | complete) share the same tool slot in
// the model's tool block (cache-stable). Rendering branches here so each variant
// gets its own visual treatment. Status is a separate tool (team_status) — not
// in this dispatcher. When `input.action` is missing (e.g. mid-input-streaming,
// before the action key has been parsed), fall back to a generic "team task" row.

export function TeamTaskInline(props: ToolInlineComponentProps) {
  const action = (props.part.input as { action?: string } | undefined)?.action;
  switch (action) {
    case "create":
      return <TeamTaskCreateInline {...props} />;
    case "claim":
      return <TeamTaskClaimInline {...props} />;
    case "complete":
      return <TeamTaskCompleteInline {...props} />;
    default:
      return <ToolCompactRow part={props.part} icon={<ListPlus className="size-3.5" />} primary="team task" />;
  }
}

// ── team_mail ──

export function TeamMessageInline({ part }: ToolInlineComponentProps) {
  const input = part.input as TeamMailInput | undefined;
  const to = input?.to ?? "member";
  const content = input?.content ?? "";
  const target = to === "broadcast" ? "all" : to.slice(0, 8);

  return (
    <ToolCompactRow
      part={part}
      icon={<MessageSquare className="size-3.5" />}
      iconColor="text-blue-500"
      primary={
        <>
          <span className="font-mono text-[10px]">{target}</span>
          <span className="text-muted-foreground ml-1.5 italic">“{truncate(content, 60)}”</span>
        </>
      }
    />
  );
}

// ── team_dissolve ──

export function TeamDissolveInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as { teamId?: string } | undefined;
  const output = part.output as TeamDissolveOutput | undefined;

  const { dissolveTeam } = useTeamActions();
  useEffect(() => {
    const teamId = output?.teamId ?? input?.teamId;
    if (!teamId || part.state !== "output-available") return;
    dissolveTeam(teamId);
  }, [output?.teamId, input?.teamId, part.state, dissolveTeam]);

  return (
    <ToolCompactRow
      part={part}
      icon={<Square className="size-3.5" />}
      primary={output?.status === "completed" ? t("teamDissolvedDone") : t("teamDissolved")}
    />
  );
}
