"use client";

import { useEffect } from "react";
import { Bot, CheckCircle, Circle, Clock, MessageSquare, ShieldAlert, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { SpawnTeamInput, SpawnTeamOutput } from "@zapvol/common/tools/team.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { ToolContent, ToolView } from "@/components/ai-elements/tool-view";
import { Progress } from "@/components/ui/progress";
import {
  useTeamActions,
  useTeamState,
  type TeamMemberState,
  type TeamState,
  type TeamTaskState,
} from "@/stores/team-store";

// ── Heartbeat dot ──

function HeartbeatDot({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-4 items-center justify-center", className)}>
      <span className="bg-primary size-2 animate-[var(--animate-heartbeat)] rounded-full" />
    </span>
  );
}

// ── Member status icon ──

function MemberStatusIcon({ status }: { status: string }) {
  switch (status) {
    case "running":
      return <HeartbeatDot className="size-3" />;
    case "completed":
      return <CheckCircle className="size-3 text-emerald-500" />;
    case "error":
      return <ShieldAlert className="text-destructive size-3" />;
    default:
      return <Circle className="text-muted-foreground/40 size-3" />;
  }
}

// ── Task status icon ──

function TaskStatusIcon({ status }: { status: string }) {
  if (status === "in_progress") return <HeartbeatDot className="size-3" />;
  if (status === "completed") return <CheckCircle className="size-3 text-emerald-500" />;
  if (status === "blocked") return <Clock className="size-3 text-amber-500" />;
  if (status === "claimable") return <Circle className="text-primary size-3" />;
  return <Circle className="text-muted-foreground/40 size-3" />;
}

const TASK_STATUS_LABELS: Record<string, { color: string; label: string }> = {
  completed: { color: "text-emerald-500", label: "completed" },
  in_progress: { color: "text-primary", label: "in progress" },
  claimable: { color: "text-primary", label: "claimable" },
  blocked: { color: "text-amber-500", label: "blocked" },
  pending: { color: "text-muted-foreground/40", label: "pending" },
};

// ── Section header ──

function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <h4 className="text-muted-foreground text-[10px] font-semibold tracking-wider uppercase">{children}</h4>
      {right && <span className="text-muted-foreground text-[10px]">{right}</span>}
    </div>
  );
}

// ── Spawning card (initial, before output) ──

function SpawningCard({
  name,
  agentType,
  index,
  spawningLabel,
}: {
  name: string;
  agentType: string;
  index: number;
  spawningLabel: string;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border px-3 py-2.5",
        "border-primary/20 bg-primary/5",
        "animate-pulse",
      )}
      style={{ animationDelay: `${index * 200}ms` }}
    >
      <div className="via-primary/10 absolute inset-0 animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent to-transparent" />
      <div className="relative flex items-center gap-2.5">
        <div className="bg-primary/20 flex size-7 items-center justify-center rounded-full">
          <HeartbeatDot />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-foreground truncate text-xs font-medium">{name}</div>
          <div className="text-muted-foreground truncate font-mono text-[10px]">{agentType}</div>
        </div>
        <Shimmer className="text-[10px]">{spawningLabel}</Shimmer>
      </div>
    </div>
  );
}

// ── Live dashboard (reads from store, used in panel) ──

function TeamDashboard({ team, t }: { team: TeamState; t: (key: string) => string }) {
  const completedCount = team.tasks.filter((t) => t.status === "completed").length;
  const progressPercent = team.tasks.length > 0 ? Math.round((completedCount / team.tasks.length) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Members */}
      <div className="space-y-2">
        <SectionLabel>{t("members")}</SectionLabel>
        <div className="space-y-1">
          {team.members.map((m) => (
            <div key={m.id} className="hover:bg-muted/30 flex items-center gap-2 rounded px-2 py-1 text-xs">
              <MemberStatusIcon status={m.status} />
              <span className="text-foreground flex-1 truncate font-medium">{m.name}</span>
              <span className="text-muted-foreground font-mono text-[10px]">{m.agentType}</span>
              <span
                className={cn(
                  "text-[10px]",
                  m.status === "running"
                    ? "text-primary"
                    : m.status === "completed"
                      ? "text-emerald-500"
                      : m.status === "error"
                        ? "text-destructive"
                        : "text-muted-foreground",
                )}
              >
                {m.status}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Tasks */}
      {team.tasks.length > 0 && (
        <div className="space-y-2">
          <SectionLabel right={`${completedCount}/${team.tasks.length}`}>{t("tasks")}</SectionLabel>
          <Progress value={progressPercent} className="h-1.5" />
          <div className="space-y-0.5">
            {team.tasks.map((t, i) => {
              const config = TASK_STATUS_LABELS[t.status] ?? TASK_STATUS_LABELS.pending;
              return (
                <div key={t.id} className="hover:bg-muted/30 flex items-start gap-2 rounded px-2 py-1 text-xs">
                  <div className="flex flex-col items-center pt-0.5">
                    <TaskStatusIcon status={t.status} />
                    {i < team.tasks.length - 1 && (
                      <div className="border-muted-foreground/20 mt-0.5 h-3 w-px border-l border-dashed" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "truncate font-medium",
                        t.status === "completed" ? "text-muted-foreground line-through" : "text-foreground",
                      )}
                    >
                      {t.title}
                    </div>
                    {t.resultSummary && (
                      <div className="text-muted-foreground mt-0.5 line-clamp-1 text-[10px]">{t.resultSummary}</div>
                    )}
                  </div>
                  <div className="text-muted-foreground shrink-0 text-[10px]">
                    <span className={config.color}>{config.label}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// Panel Component (full detail — right side panel, live from store)
// ════════════════════════════════════════════════════════════════════

export function SpawnTeamComponent({ part }: ToolComponentProps<SpawnTeamOutput>) {
  const { t } = useTranslation("team");
  const input = part.input as SpawnTeamInput | undefined;
  const output = part.output;
  const isSpawning = part.state === "input-available" || part.state === "input-streaming";
  const teamId = output?.teamId;

  const { initTeam } = useTeamActions();
  const toolCallId = (part as unknown as { toolCallId?: string }).toolCallId;
  useEffect(() => {
    if (!output) return;
    initTeam({
      teamId: output.teamId,
      name: output.name,
      status: "active",
      members: output.members.map((m) => ({
        id: m.id,
        name: m.name,
        agentType: m.agentType,
        status: m.status as TeamMemberState["status"],
      })),
      tasks: [],
      pendingMessages: 0,
      spawnToolCallId: toolCallId,
    });
  }, [output?.teamId, initTeam, toolCallId]);

  // Subscribe to live state
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? "Agent Team";
  const isActive = liveState?.status === "active";

  return (
    <ToolView
      part={part}
      title={
        <span className="flex items-center gap-1.5">
          <Users className="text-primary size-3.5" />
          <span className="truncate">{teamName}</span>
          {liveState && (
            <span className={cn("size-1.5 rounded-full", isActive ? "bg-emerald-500" : "bg-muted-foreground")} />
          )}
        </span>
      }
      footer={
        isSpawning ? (
          <div className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            <HeartbeatDot />
            {t("spawningMembers", { count: input?.members?.length ?? 0 })}
          </div>
        ) : liveState ? (
          <div className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            {isActive ? <HeartbeatDot /> : <CheckCircle className="size-3 text-emerald-500" />}
            {liveState.tasks.length > 0
              ? `${liveState.tasks.filter((tt) => tt.status === "completed").length}/${liveState.tasks.length} ${t("tasks").toLowerCase()}`
              : `${liveState.members.length} ${t("members").toLowerCase()}`}
          </div>
        ) : (
          <div className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            <CheckCircle className="size-3 text-emerald-500" />
            {t("teamReady")}
          </div>
        )
      }
    >
      <ToolContent>
        {isSpawning ? (
          <div className="space-y-2">
            {(input?.members ?? []).map((m, i) => (
              <SpawningCard key={i} name={m.name} agentType={m.agentType} index={i} spawningLabel={t("spawning")} />
            ))}
          </div>
        ) : liveState ? (
          <TeamDashboard team={liveState} t={t} />
        ) : output ? (
          /* Fallback if store hasn't hydrated yet */
          <div className="space-y-1">
            {output.members.map((m) => (
              <div key={m.id} className="flex items-center gap-2 rounded px-2 py-1 text-xs">
                <MemberStatusIcon status={m.status} />
                <span className="font-medium">{m.name}</span>
                <span className="text-muted-foreground font-mono text-[10px]">{m.agentType}</span>
              </div>
            ))}
          </div>
        ) : null}
      </ToolContent>
    </ToolView>
  );
}

// ════════════════════════════════════════════════════════════════════
// Inline Component (compact — in chat stream, live from store)
// ════════════════════════════════════════════════════════════════════

export function SpawnTeamInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as SpawnTeamInput | undefined;
  const output = part.output as SpawnTeamOutput | undefined;
  const isSpawning = part.state === "input-available" || part.state === "input-streaming";
  const teamId = output?.teamId;

  // Subscribe to live state
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? "Agent Team";

  // Derived stats from live state (or fallback to output)
  const members = liveState?.members ?? output?.members ?? [];
  const tasks = liveState?.tasks ?? [];
  const completedCount = tasks.filter((t) => t.status === "completed").length;
  const runningMembers = members.filter((m) => m.status === "running").length;
  const errorMembers = members.filter((m) => m.status === "error").length;
  const pendingMessages = liveState?.pendingMessages ?? 0;
  const isActive = liveState?.status === "active";

  return (
    <div className="flex items-center gap-2 py-1 text-xs">
      <Users className="text-primary size-3.5 shrink-0" />
      <span className="text-foreground font-medium">{teamName}</span>

      {isSpawning ? (
        <span className="text-muted-foreground flex items-center gap-1.5">
          <span className="bg-primary size-1.5 animate-[var(--animate-heartbeat)] rounded-full" />
          {t("spawningMembers", { count: input?.members?.length ?? 0 })}
        </span>
      ) : (
        <>
          {/* Progress bar (only when tasks exist) */}
          {tasks.length > 0 && (
            <div className="flex items-center gap-1.5">
              <div className="bg-primary/20 h-1.5 w-16 overflow-hidden rounded-full">
                <div
                  className="bg-primary h-full rounded-full transition-all"
                  style={{ width: `${tasks.length > 0 ? (completedCount / tasks.length) * 100 : 0}%` }}
                />
              </div>
              <span className="text-muted-foreground text-[10px]">
                {completedCount}/{tasks.length}
              </span>
            </div>
          )}

          {/* Member status dots */}
          {tasks.length === 0 && members.length > 0 && (
            <span className="flex items-center gap-1">
              {members.map((m) => (
                <span
                  key={m.id}
                  className={cn(
                    "size-1.5 rounded-full",
                    m.status === "running"
                      ? "bg-primary animate-[var(--animate-heartbeat)]"
                      : m.status === "error"
                        ? "bg-destructive"
                        : m.status === "completed"
                          ? "bg-emerald-500"
                          : "bg-muted-foreground/40",
                  )}
                  title={`${m.name} (${m.status})`}
                />
              ))}
            </span>
          )}

          {/* Running / error count (when tasks exist) */}
          {tasks.length > 0 && runningMembers > 0 && (
            <span className="flex items-center gap-0.5">
              <span className="bg-primary size-1.5 animate-[var(--animate-heartbeat)] rounded-full" />
              <span className="text-primary text-[10px]">{runningMembers}</span>
            </span>
          )}
          {errorMembers > 0 && (
            <span className="flex items-center gap-0.5">
              <span className="bg-destructive size-1.5 rounded-full" />
              <span className="text-destructive text-[10px]">{errorMembers}</span>
            </span>
          )}

          {/* Pending messages */}
          {pendingMessages > 0 && (
            <span className="text-muted-foreground flex items-center gap-0.5">
              <MessageSquare className="size-3" />
              <span className="text-[10px]">{pendingMessages}</span>
            </span>
          )}

          {/* Dissolved indicator */}
          {!isActive && liveState && <span className="text-muted-foreground text-[10px]">{t("done")}</span>}
        </>
      )}
    </div>
  );
}
