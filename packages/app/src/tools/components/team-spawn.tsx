"use client";

import { useEffect } from "react";
import { CheckCircle, Circle, Clock, MessageSquare, ShieldAlert, Users, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { TeamCreateInput, TeamCreateOutput } from "@zapvol/common/tools/team.tool";

import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  ToolBarHeader,
  ToolContent,
  ToolHeaderAgent,
  ToolHeaderBadge,
  ToolRoot,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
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
      <span className="bg-muted-foreground size-2 animate-[var(--animate-heartbeat)] rounded-full" />
    </span>
  );
}

// ── Member status icon ──

function MemberStatusIcon({ status }: { status: string }) {
  switch (status) {
    case "working":
      return <HeartbeatDot className="size-3" />;
    case "idle":
      return <Circle className="text-muted-foreground size-3" />;
    case "done":
      return <CheckCircle className="size-3 text-emerald-500" />;
    case "failed":
      return <ShieldAlert className="text-destructive size-3" />;
    case "spawning":
    default:
      return <Circle className="text-muted-foreground/40 size-3" />;
  }
}

// ── Task status icon ──

function TaskStatusIcon({ status }: { status: string }) {
  if (status === "in_progress") return <HeartbeatDot className="size-3" />;
  if (status === "completed") return <CheckCircle className="size-3 text-emerald-500" />;
  if (status === "failed") return <XCircle className="text-destructive size-3" />;
  if (status === "blocked") return <Clock className="size-3 text-amber-500" />;
  if (status === "claimable") return <Circle className="text-muted-foreground size-3" />;
  return <Circle className="text-muted-foreground/40 size-3" />;
}

const TASK_STATUS_LABELS: Record<string, { color: string; label: string }> = {
  completed: { color: "text-emerald-500", label: "completed" },
  in_progress: { color: "text-muted-foreground", label: "in progress" },
  claimable: { color: "text-muted-foreground", label: "claimable" },
  blocked: { color: "text-amber-500", label: "blocked" },
  pending: { color: "text-muted-foreground/40", label: "pending" },
  failed: { color: "text-destructive", label: "failed" },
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
        "border-border/60 bg-muted/30",
        "animate-pulse",
      )}
      style={{ animationDelay: `${index * 200}ms` }}
    >
      <div className="via-muted-foreground/10 absolute inset-0 animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent to-transparent" />
      <div className="relative flex items-center gap-2.5">
        <div className="bg-muted flex size-7 items-center justify-center rounded-full">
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

function TeamDashboard({
  team,
  t,
}: {
  team: TeamState;
  t: (key: string, vars?: Record<string, unknown>) => string;
}) {
  const completedCount = team.tasks.filter((task) => task.status === "completed").length;
  const failedCount = team.tasks.filter((task) => task.status === "failed").length;
  const totalCount = team.tasks.length;
  // Progress counts both completed and failed as "settled" — visually the bar is
  // total work resolved; failed gets a distinct red segment.
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const failedPercent = totalCount > 0 ? Math.round((failedCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-4">
      {/* Members */}
      <div className="space-y-2">
        <SectionLabel>{t("members")}</SectionLabel>
        <div className="space-y-1">
          {team.members.map((m) => {
            const currentTask = m.currentTaskId
              ? team.tasks.find((tt) => tt.id === m.currentTaskId)
              : undefined;
            return (
              <div key={m.id} className="hover:bg-muted/30 flex items-center gap-2 rounded px-2 py-1 text-xs">
                <MemberStatusIcon status={m.status} />
                <span className="text-foreground shrink-0 truncate font-medium">{m.name}</span>
                {currentTask && (
                  <span className="text-muted-foreground min-w-0 truncate text-[10px]">
                    {t("workingOn")} {currentTask.title}
                  </span>
                )}
                <span className="text-muted-foreground ml-auto font-mono text-[10px]">{m.agentType}</span>
                <span
                  className={cn(
                    "shrink-0 text-[10px]",
                    m.status === "done"
                      ? "text-emerald-500"
                      : m.status === "failed"
                        ? "text-destructive"
                        : m.status === "working"
                          ? "text-foreground"
                          : "text-muted-foreground",
                  )}
                >
                  {t(`memberStatus.${m.status}`)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tasks */}
      {totalCount > 0 && (
        <div className="space-y-2">
          <SectionLabel
            right={
              failedCount > 0
                ? t("tasksProgressWithFailed", { completed: completedCount, total: totalCount, failed: failedCount })
                : `${completedCount}/${totalCount}`
            }
          >
            {t("tasks")}
          </SectionLabel>
          {/* Two-segment progress: completed (default) + failed (red) */}
          <div className="bg-muted relative h-1.5 w-full overflow-hidden rounded-full">
            <Progress value={progressPercent} className="absolute inset-0 h-1.5 bg-transparent" />
            {failedPercent > 0 && (
              <div
                className="bg-destructive absolute inset-y-0 h-1.5"
                style={{ left: `${progressPercent}%`, width: `${failedPercent}%` }}
              />
            )}
          </div>
          <div className="space-y-0.5">
            {team.tasks.map((task, i) => {
              const config = TASK_STATUS_LABELS[task.status] ?? TASK_STATUS_LABELS.pending;
              return (
                <div key={task.id} className="hover:bg-muted/30 flex items-start gap-2 rounded px-2 py-1 text-xs">
                  <div className="flex flex-col items-center pt-0.5">
                    <TaskStatusIcon status={task.status} />
                    {i < team.tasks.length - 1 && (
                      <div className="border-muted-foreground/20 mt-0.5 h-3 w-px border-l border-dashed" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "truncate font-medium",
                        task.status === "completed"
                          ? "text-muted-foreground line-through"
                          : task.status === "failed"
                            ? "text-destructive"
                            : "text-foreground",
                      )}
                    >
                      {task.title}
                    </div>
                    {task.resultSummary && (
                      <div className="text-muted-foreground mt-0.5 line-clamp-1 text-[10px]">{task.resultSummary}</div>
                    )}
                    {task.failureReason && (
                      <div className="text-destructive/80 mt-0.5 line-clamp-2 text-[10px]">{task.failureReason}</div>
                    )}
                  </div>
                  <div className="shrink-0 text-[10px]">
                    <span className={config.color}>{t(`taskStatus.${task.status}`)}</span>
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

export function TeamCreateComponent({ part }: ToolComponentProps<TeamCreateOutput>) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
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
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderAgent title={teamName} />
        {liveState && (
          <ToolHeaderBadge tone={isActive ? "emerald" : "muted"}>{isActive ? "active" : "ended"}</ToolHeaderBadge>
        )}
      </ToolBarHeader>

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

      <ToolStatusBar>
        {isSpawning ? (
          <span className="flex items-center gap-1.5">
            <HeartbeatDot />
            {t("spawningMembers", { count: input?.members?.length ?? 0 })}
          </span>
        ) : liveState ? (
          <span className="flex items-center gap-1.5">
            {isActive ? <HeartbeatDot /> : <CheckCircle className="size-3 text-emerald-500" />}
            {liveState.tasks.length > 0
              ? `${liveState.tasks.filter((tt) => tt.status === "completed").length}/${liveState.tasks.length} ${t("tasks").toLowerCase()}`
              : `${liveState.members.length} ${t("members").toLowerCase()}`}
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <CheckCircle className="size-3 text-emerald-500" />
            {t("teamReady")}
          </span>
        )}
      </ToolStatusBar>
    </ToolRoot>
  );
}

// ════════════════════════════════════════════════════════════════════
// Inline Component (compact — in chat stream, live from store)
// ════════════════════════════════════════════════════════════════════

export function TeamCreateInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
  const output = part.output as TeamCreateOutput | undefined;
  const isSpawning = part.state === "input-available" || part.state === "input-streaming";
  const teamId = output?.teamId;

  // Subscribe to live state
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? "Agent Team";

  // Derived stats from live state (or fallback to output)
  const members = liveState?.members ?? output?.members ?? [];
  const tasks = liveState?.tasks ?? [];
  const completedCount = tasks.filter((tt) => tt.status === "completed").length;
  const failedCount = tasks.filter((tt) => tt.status === "failed").length;
  const workingMembers = members.filter((m) => m.status === "working").length;
  const failedMembers = members.filter((m) => m.status === "failed").length;
  const pendingMessages = liveState?.pendingMessages ?? 0;
  const isActive = liveState?.status === "active";

  return (
    <div className="flex items-center gap-2 py-1 text-xs">
      <Users className="text-muted-foreground size-3.5 shrink-0" />
      <span className="text-foreground font-medium">{teamName}</span>

      {isSpawning ? (
        <span className="text-muted-foreground flex items-center gap-1.5">
          <span className="bg-muted-foreground size-1.5 animate-[var(--animate-heartbeat)] rounded-full" />
          {t("spawningMembers", { count: input?.members?.length ?? 0 })}
        </span>
      ) : (
        <>
          {/* Progress bar (only when tasks exist) — two-segment: completed + failed */}
          {tasks.length > 0 && (
            <div className="flex items-center gap-1.5">
              <div className="bg-muted relative h-1.5 w-16 overflow-hidden rounded-full">
                <div
                  className="bg-muted-foreground/60 absolute inset-y-0 left-0 h-full rounded-l-full transition-all"
                  style={{ width: `${(completedCount / tasks.length) * 100}%` }}
                />
                {failedCount > 0 && (
                  <div
                    className="bg-destructive absolute inset-y-0 h-full transition-all"
                    style={{
                      left: `${(completedCount / tasks.length) * 100}%`,
                      width: `${(failedCount / tasks.length) * 100}%`,
                    }}
                  />
                )}
              </div>
              <span className="text-muted-foreground text-[10px]">
                {completedCount}/{tasks.length}
                {failedCount > 0 && <span className="text-destructive ml-1">·{failedCount}</span>}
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
                    m.status === "working"
                      ? "bg-muted-foreground animate-[var(--animate-heartbeat)]"
                      : m.status === "failed"
                        ? "bg-destructive"
                        : m.status === "done"
                          ? "bg-emerald-500"
                          : "bg-muted-foreground/40",
                  )}
                  title={`${m.name} (${m.status})`}
                />
              ))}
            </span>
          )}

          {/* Working / failed member count (when tasks exist) */}
          {tasks.length > 0 && workingMembers > 0 && (
            <span className="flex items-center gap-0.5">
              <span className="bg-muted-foreground size-1.5 animate-[var(--animate-heartbeat)] rounded-full" />
              <span className="text-muted-foreground text-[10px]">{workingMembers}</span>
            </span>
          )}
          {failedMembers > 0 && (
            <span className="flex items-center gap-0.5">
              <span className="bg-destructive size-1.5 rounded-full" />
              <span className="text-destructive text-[10px]">{failedMembers}</span>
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
