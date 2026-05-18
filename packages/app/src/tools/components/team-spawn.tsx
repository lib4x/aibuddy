"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle, Circle, Clock, MessageSquare, ShieldAlert, Users, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps, ZapvolMessagePart } from "@zapvol/common";
import type { TeamCreateInput, TeamCreateOutput } from "@zapvol/common/tools/team.tool";

import { cn } from "@/lib/utils";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  ToolBarHeader,
  ToolContent,
  ToolHeaderAgent,
  ToolHeaderBadge,
  ToolRoot,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { MessagePart } from "@/components/message/message-part";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTeamClient } from "@/context/service-context";
import {
  useTeamActions,
  useTeamState,
  useTeamStore,
  type TeamMemberState,
  type TeamState,
  type TeamTaskState,
} from "@/stores/team-store";

// ── Relative-time renderer ─────────────────────────────────────────
//
// Renders "8s" / "3m" / "1h" since the given timestamp. Re-renders every 10s
// so the user sees a moving freshness counter — the critical UX signal that
// distinguishes "team is alive, just thinking" from "this hung 5 minutes ago".
// Co-located here because only the team cards need it; promote if reused.

function RelativeTime({ at }: { at: number | undefined }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Pause the tick when the tab isn't visible — N team cards in chat history
    // would otherwise each fire a setState every 10s for nothing.
    let id: ReturnType<typeof setInterval> | null = null;
    const tick = () => setNow(Date.now());
    const start = () => {
      if (!id) id = setInterval(tick, 10_000);
    };
    const stop = () => {
      if (id) {
        clearInterval(id);
        id = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else {
        tick();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  if (!at) return null;
  const diffSec = Math.max(0, Math.floor((now - at) / 1000));
  let text: string;
  if (diffSec < 5) text = "just now";
  else if (diffSec < 60) text = `${diffSec}s ago`;
  else if (diffSec < 3600) text = `${Math.floor(diffSec / 60)}m ago`;
  else text = `${Math.floor(diffSec / 3600)}h ago`;
  return <span>{text}</span>;
}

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

// ── Per-member streaming feed ─────────────────────────────────────
//
// Renders each member's live UIMessageParts in chronological order using the
// same MessagePart component the chat stream uses. Parts arrive via the
// "team:member-part" WS event broadcast from runMemberStream's for-await loop
// (see backend's team-execution.ts) and land in teamStore.memberParts[memberId].
//
// Visible only in the panel view — chat stream's inline card stays compact.
// Sections collapse a member with zero parts to avoid empty boxes during
// spawning. Renderer ignores tool callbacks (no HITL inside member streams).

/**
 * Re-derive a member's display status from current task state at render time.
 *
 * The backend's team_status output computes "working" by intersecting members
 * with in_progress tasks, but that snapshot is captured at the moment the LLM
 * called the tool. When the task subsequently completes, no WS event resets
 * the cached `status` field in the store — the member appears as "working"
 * forever in the UI. This helper recomputes from the source of truth (task
 * list) on every render so the UI stays consistent with task transitions.
 */
function deriveMemberDisplayStatus(member: TeamMemberState, tasks: TeamTaskState[]): TeamMemberState["status"] {
  const hasInProgress = tasks.some((t) => t.assignedTo === member.id && t.status === "in_progress");
  if (hasInProgress) return "working";
  // No in-progress task — a stale "working" should fall back to "idle".
  // Terminal states (done / failed) and "spawning" are kept as-is since they
  // can't be derived from task state alone.
  if (member.status === "working") return "idle";
  return member.status;
}

// Tiny status dot rendered inside the tab label — at-a-glance scan across
// all members without opening their feed.
function TabStatusDot({ status }: { status: TeamMemberState["status"] }) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "working" && "animate-[var(--animate-heartbeat)] bg-blue-500",
        status === "done" && "bg-emerald-500",
        status === "failed" && "bg-destructive",
        status === "idle" && "bg-muted-foreground/40",
        status === "spawning" && "bg-muted-foreground/20",
      )}
    />
  );
}

function MemberStreamsFeed({
  team,
  t,
}: {
  team: TeamState;
  t: (key: string, vars?: Record<string, unknown>) => string;
}) {
  // Filter Lead out — Lead doesn't run a member stream, so it has no parts.
  const visibleMembers = team.members.filter((m) => m.agentType !== "lead");
  // Section is shown if any non-Lead member has tasks OR parts. Tasks alone
  // give the panel something meaningful to display (the brief Lead sent) even
  // before the member produces its first stream chunk.
  const anyHasContent = visibleMembers.some(
    (m) => (team.memberParts[m.id]?.length ?? 0) > 0 || team.tasks.some((task) => task.assignedTo === m.id),
  );

  // Default to first member with any activity; falls back to first member.
  const defaultMember = visibleMembers.find((m) => (team.memberParts[m.id]?.length ?? 0) > 0) ?? visibleMembers[0];

  if (!anyHasContent || !defaultMember) return null;

  return (
    // flex column fills ToolContent stretch area; tabs shrink-0 stay pinned
    // at top, feed scroll takes remaining height. Padding lives here so the
    // header strip + tabs share margins consistently.
    <div className="flex h-full min-h-0 flex-col gap-3 px-3 pt-2 pb-1">
      {/* Tabs — pill style (bg-muted container, active member highlighted as
          a raised pill) to match the project's chat-detail-panel "bubble tabs"
          convention. Status dot on each tab so users scan all member states
          without switching tabs. */}
      <Tabs defaultValue={defaultMember.id} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList className="flex w-full shrink-0">
          {visibleMembers.map((m) => {
            const partCount = team.memberParts[m.id]?.length ?? 0;
            const displayStatus = deriveMemberDisplayStatus(m, team.tasks);
            return (
              <TabsTrigger key={m.id} value={m.id} className="cursor-pointer gap-1.5 text-xs">
                <TabStatusDot status={displayStatus} />
                <span className="truncate">{m.name}</span>
                {partCount > 0 && (
                  <span className="text-muted-foreground/70 text-[10px] tabular-nums">{partCount}</span>
                )}
              </TabsTrigger>
            );
          })}
        </TabsList>

        {visibleMembers.map((m) => {
          const parts = team.memberParts[m.id] ?? [];
          const displayStatus = deriveMemberDisplayStatus(m, team.tasks);
          // Tasks assigned to this member, oldest first — rendered as
          // right-aligned "user message" bubbles (the task is what Lead
          // sent to this member), with member parts below as the reply.
          const memberTasks = team.tasks.filter((task) => task.assignedTo === m.id);
          const hasContent = memberTasks.length > 0 || parts.length > 0;
          return (
            // TabsContent itself is flex-1 (from Radix default). We make its
            // child the scroll surface so the feed fills all available vertical
            // space without a hardcoded max-height.
            <TabsContent key={m.id} value={m.id} className="mt-0 min-h-0 data-[state=inactive]:hidden">
              {!hasContent ? (
                <div className="text-muted-foreground/70 rounded-md border border-dashed py-6 text-center text-xs">
                  {t("noMemberActivity", { name: m.name })}
                </div>
              ) : (
                // MaskScrollArea fills the tab's remaining height. No border
                // here — the panel's outer card frame is the container; an
                // inner border would create visual nesting. Just top/bottom
                // fade for "more content above/below" affordance.
                <MaskScrollArea className="h-full text-xs">
                  <div className="flex flex-col gap-3 pb-3">
                    {memberTasks.map((task) => (
                      <Message from="user" key={task.id}>
                        <MessageContent>
                          <div className="leading-snug font-medium">{task.title}</div>
                          {task.prompt && (
                            <div className="text-muted-foreground/90 mt-1.5 line-clamp-6 text-xs whitespace-pre-wrap">
                              {task.prompt}
                            </div>
                          )}
                        </MessageContent>
                      </Message>
                    ))}
                    {parts.length > 0 && (
                      <Message from="assistant">
                        <div className="flex flex-col gap-1.5">
                          {parts.map((p, i) => (
                            <MessagePart
                              key={i}
                              part={p as ZapvolMessagePart}
                              role="assistant"
                              isStreaming={i === parts.length - 1 && displayStatus === "working"}
                            />
                          ))}
                        </div>
                      </Message>
                    )}
                  </div>
                </MaskScrollArea>
              )}
            </TabsContent>
          );
        })}
      </Tabs>
    </div>
  );
}

// ── Live dashboard (reads from store, used in panel) ──

function TeamDashboard({ team, t }: { team: TeamState; t: (key: string, vars?: Record<string, unknown>) => string }) {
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
            // Derive from task state — store may carry stale "working" after
            // task completion (team_status snapshot doesn't auto-invalidate).
            const status = deriveMemberDisplayStatus(m, team.tasks);
            const currentTask = m.currentTaskId
              ? team.tasks.find((tt) => tt.id === m.currentTaskId && tt.status === "in_progress")
              : undefined;
            return (
              <div key={m.id} className="hover:bg-muted/30 flex items-center gap-2 rounded px-2 py-1 text-xs">
                <MemberStatusIcon status={status} />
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
                    status === "done"
                      ? "text-emerald-500"
                      : status === "failed"
                        ? "text-destructive"
                        : status === "working"
                          ? "text-foreground"
                          : "text-muted-foreground",
                  )}
                >
                  {t(`memberStatus.${status}`)}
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

  const { initTeam, updateTeam, addTask, replaceMemberParts } = useTeamActions();
  const teamClient = useTeamClient();
  const toolCallId = (part as unknown as { toolCallId?: string }).toolCallId;

  // Seed basic skeleton from team_create output ONLY if the store doesn't
  // already track this team. Important: initTeam REPLACES the entry (only
  // memberParts is preserved), so calling it unconditionally would wipe
  // tasks the LLM has produced via team_status / team_task and reset member
  // statuses to the spawning snapshot captured in team_create's output.
  //
  // On a re-mount (panel close+reopen, chat re-render, etc.) the live store
  // is the authoritative source — the snapshot useEffect below will refresh
  // it from PG without going through this initialization path.
  useEffect(() => {
    if (!output) return;
    const teamId = output.teamId;
    const existing = useTeamStore.getState().teams[teamId];
    if (existing) {
      // Team already seeded — just keep the spawnToolCallId fresh so wake
      // events route to whichever card is currently mounted.
      if (existing.spawnToolCallId !== toolCallId) {
        updateTeam(teamId, { spawnToolCallId: toolCallId });
      }
      return;
    }
    initTeam({
      teamId,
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
  }, [output, initTeam, updateTeam, toolCallId]);

  // Subscribe to live state
  const liveState = useTeamState(teamId);

  // Snapshot hydration — fetches GET /api/teams/:teamId/snapshot once per
  // component-instance to sync PG truth into the store. Runs on EVERY mount
  // (panel close+reopen → fresh fetch) because the store can drift between
  // team_status snapshots: when tasks complete asynchronously the backend
  // updates PG but Lead may not call team_status again (per-run cap), so
  // task / member.status in store stays stale. Refetching at mount catches up.
  //
  // memberParts is handled per-member: if WS has already streamed live data
  // (parts non-empty in store), we don't overwrite — PG's assembled parts
  // are only authoritative for finished streams; mid-flight streams have
  // nothing in PG yet but everything in WS.
  const hydratedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!teamId || !output) return;
    if (hydratedRef.current.has(teamId)) return;
    hydratedRef.current.add(teamId);

    void teamClient
      .getSnapshot(teamId)
      .then((snap) => {
        if (!snap?.team) return;
        updateTeam(teamId, {
          status: snap.team.status as "active" | "completed" | "aborted",
          members: snap.members.map((m) => ({
            id: m.id,
            name: m.name,
            agentType: m.agentType,
            status: m.status as TeamMemberState["status"],
          })),
          pendingMessages: snap.pendingMails,
        });
        // addTask is upsert (merges by id), so calling it for every PG task
        // overwrites stale status/result/failureReason with fresh values.
        for (const task of snap.tasks) {
          addTask(teamId, {
            id: task.id,
            title: task.title,
            prompt: task.prompt,
            status: task.status as TeamTaskState["status"],
            assignedTo: task.assignedTo,
            resultSummary: task.result?.summary,
            failureReason: task.failureReason,
          });
        }
        // memberParts: only fill members with NO existing WS data, to avoid
        // wiping a mid-stream member's live feed with empty PG state.
        const byMember = new Map<string, unknown[]>();
        for (const mm of snap.memberMessages) {
          const acc = byMember.get(mm.memberId) ?? [];
          acc.push(...mm.parts);
          byMember.set(mm.memberId, acc);
        }
        const currentMemberParts = useTeamStore.getState().teams[teamId]?.memberParts ?? {};
        for (const [memberId, parts] of byMember) {
          const liveCount = currentMemberParts[memberId]?.length ?? 0;
          if (liveCount === 0 && parts.length > 0) {
            replaceMemberParts(teamId, memberId, parts);
          }
        }
      })
      .catch((err) => {
        // Best-effort hydration — log so we notice 401 / 404 / 500 in dev
        // but don't crash the panel.
        // eslint-disable-next-line no-console
        console.warn("team snapshot hydration failed", { teamId, err });
      });
  }, [teamId, output, teamClient, updateTeam, addTask, replaceMemberParts]);

  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");
  const isActive = liveState?.status === "active";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderAgent title={teamName} />
        {liveState && (
          <ToolHeaderBadge tone={isActive ? "emerald" : "muted"}>{isActive ? "active" : "ended"}</ToolHeaderBadge>
        )}
      </ToolBarHeader>

      <ToolContent stretch>
        {isSpawning ? (
          <div className="space-y-2 px-3 py-2">
            {(input?.members ?? []).map((m, i) => (
              <SpawningCard key={i} name={m.name} agentType={m.agentType} index={i} spawningLabel={t("spawning")} />
            ))}
          </div>
        ) : liveState ? (
          // stretch mode → MemberStreamsFeed owns the entire content area:
          // tabs at top (shrink-0), feed scroll fills remaining height.
          // No outer ScrollArea wrapping; single scroll surface.
          <MemberStreamsFeed team={liveState} t={t} />
        ) : output ? (
          /* Fallback if store hasn't hydrated yet */
          <div className="space-y-1 px-3 py-2">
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
// Inline Component — chat-stream compact card
// ════════════════════════════════════════════════════════════════════
// Subscribes to teamStore by teamId so wake-driven writes in later turns
// update this same card in place (rather than scattering across the chat
// history). Density target ~120px for 3 members.

export function TeamCreateInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
  const output = part.output as TeamCreateOutput | undefined;
  const isSpawning = part.state === "input-available" || part.state === "input-streaming";
  const teamId = output?.teamId;

  // Subscribe to live state — re-renders on any cross-turn write to this team
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");
  const isActive = liveState?.status === "active";

  // ── Spawning state — team_create still in flight, no output yet ──
  if (isSpawning) {
    const previewMembers = input?.members ?? [];
    return (
      <div className="border-border/60 bg-muted/20 space-y-1.5 rounded-lg border px-3 py-2">
        <header className="flex items-center gap-2 text-xs">
          <Users className="text-muted-foreground size-3.5 shrink-0" />
          <span className="text-foreground font-medium">{teamName}</span>
          <Shimmer className="text-[10px]">{t("spawningMembers", { count: previewMembers.length })}</Shimmer>
        </header>
        <div className="space-y-0.5">
          {previewMembers.map((m, i) => (
            <div
              key={i}
              className="flex animate-pulse items-center gap-2 text-[11px]"
              style={{ animationDelay: `${i * 200}ms` }}
            >
              <span className="bg-muted-foreground/40 size-1.5 shrink-0 rounded-full" />
              <span className="text-foreground truncate font-medium">{m.name}</span>
              <span className="text-muted-foreground/70 truncate font-mono text-[10px]">{m.agentType}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ── Live state — team_create finished, dashboard reads from store ──
  // Normalize to TeamMemberState shape: store has currentTaskId, output
  // doesn't but is structurally compatible after we drop the extra fields.
  const members: TeamMemberState[] =
    liveState?.members ??
    output?.members.map((m) => ({
      id: m.id,
      name: m.name,
      agentType: m.agentType,
      status: m.status as TeamMemberState["status"],
    })) ??
    [];
  const tasks = liveState?.tasks ?? [];
  const completedCount = tasks.filter((tt) => tt.status === "completed").length;
  const failedCount = tasks.filter((tt) => tt.status === "failed").length;
  const pendingMessages = liveState?.pendingMessages ?? 0;
  const progressPct = tasks.length > 0 ? (completedCount / tasks.length) * 100 : 0;
  const failedPct = tasks.length > 0 ? (failedCount / tasks.length) * 100 : 0;

  return (
    <div className="border-border/60 space-y-1.5 rounded-lg border px-3 py-2">
      {/* Header — team name + status + last activity */}
      <header className="flex items-center gap-2 text-xs">
        <Users className="text-muted-foreground size-3.5 shrink-0" />
        <span className="text-foreground font-medium">{teamName}</span>
        {liveState && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-[10px] font-medium",
              isActive ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground",
            )}
          >
            {isActive ? t("active") : t("done")}
          </span>
        )}
        {pendingMessages > 0 && (
          <span className="text-muted-foreground flex items-center gap-0.5 text-[10px]">
            <MessageSquare className="size-3" />
            {pendingMessages}
          </span>
        )}
        {liveState && (
          <span className="text-muted-foreground/70 ml-auto text-[10px]">
            <RelativeTime at={liveState.lastActivityAt} />
          </span>
        )}
      </header>

      {/* Member rows */}
      {members.length > 0 && (
        <div className="space-y-0.5">
          {members
            .filter((m) => m.agentType !== "lead")
            .map((m) => {
              // Re-derive from task list so stale "working" auto-corrects to
              // "idle" once the in-progress task completes (see helper docstring).
              const status = deriveMemberDisplayStatus(m, tasks);
              const currentTask = m.currentTaskId
                ? tasks.find((tt) => tt.id === m.currentTaskId && tt.status === "in_progress")
                : undefined;
              return (
                <div key={m.id} className="flex items-center gap-2 text-[11px]">
                  <MemberStatusIcon status={status} />
                  <span className="text-foreground shrink-0 truncate font-medium">{m.name}</span>
                  {currentTask ? (
                    <span className="text-muted-foreground min-w-0 truncate">· {currentTask.title}</span>
                  ) : (
                    <span className="text-muted-foreground/70 min-w-0 truncate">· {t(`memberStatus.${status}`)}</span>
                  )}
                  <span
                    className={cn(
                      "ml-auto shrink-0 text-[10px]",
                      status === "done"
                        ? "text-emerald-500"
                        : status === "failed"
                          ? "text-destructive"
                          : status === "working"
                            ? "text-foreground"
                            : "text-muted-foreground/70",
                    )}
                  >
                    {t(`memberStatus.${status}`)}
                  </span>
                </div>
              );
            })}
        </div>
      )}

      {/* Progress bar — only when tasks exist */}
      {tasks.length > 0 && (
        <div className="flex items-center gap-2">
          <div className="bg-muted relative h-1.5 flex-1 overflow-hidden rounded-full">
            <div
              className="bg-muted-foreground/60 absolute inset-y-0 left-0 h-full transition-all"
              style={{ width: `${progressPct}%` }}
            />
            {failedPct > 0 && (
              <div
                className="bg-destructive absolute inset-y-0 transition-all"
                style={{ left: `${progressPct}%`, width: `${failedPct}%` }}
              />
            )}
          </div>
          <span className="text-muted-foreground shrink-0 text-[10px]">
            {completedCount}/{tasks.length}
            {failedCount > 0 && <span className="text-destructive ml-1">·{failedCount} failed</span>}
          </span>
        </div>
      )}
    </div>
  );
}
