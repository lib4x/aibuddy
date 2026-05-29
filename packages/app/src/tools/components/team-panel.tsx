"use client";

import { useEffect, useMemo, useState } from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { CheckCircle, ChevronLeft, Circle, Clock, ShieldAlert, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { MessageBody } from "@/components/message/message-body";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { useAgentList } from "@/hooks/queries/use-agent";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useSelectedMember, useTeamActions } from "@/stores/team-store";
import type { TeamMemberState, TeamState, TeamTaskState } from "@/stores/team-store";

// ════════════════════════════════════════════════════════════════════
// Shared atoms — canonical home for status icons / time / status logic.
// team-spawn.tsx imports these for its inline card; do not move back.
// ════════════════════════════════════════════════════════════════════

// ── Relative time ────────────────────────────────────────────────────
// Re-renders every 10s and pauses on hidden tabs. Used everywhere a
// "Xs ago" freshness label appears — the visual signal distinguishing
// "team is alive, just thinking" from "this hung 5 minutes ago".

export function RelativeTime({ at }: { at: number | undefined }) {
  const { t } = useTranslation("team");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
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
  if (diffSec < 5) text = t("relativeTime.justNow");
  else if (diffSec < 60) text = t("relativeTime.secondsAgo", { count: diffSec });
  else if (diffSec < 3600) text = t("relativeTime.minutesAgo", { count: Math.floor(diffSec / 60) });
  else if (diffSec < 86400) text = t("relativeTime.hoursAgo", { count: Math.floor(diffSec / 3600) });
  else text = t("relativeTime.daysAgo", { count: Math.floor(diffSec / 86400) });
  return <span>{text}</span>;
}

// ── Heartbeat dot ────────────────────────────────────────────────────

export function HeartbeatDot({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-4 items-center justify-center", className)}>
      <span className="bg-muted-foreground size-2 animate-[var(--animate-heartbeat)] rounded-full" />
    </span>
  );
}

// ── Member status icon (compact, used in roster + inline card) ──────

// Accepts plain `string` (not the narrowed union) because the panel-mode
// fallback render passes `output.members[].status` from team_create output,
// which the schema types as a free-form string until normalized into the
// store via cast.
export function MemberStatusIcon({ status }: { status: string }) {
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

// ── Task status icon (with optional rail-mount sizing) ──────────────

export function TaskStatusIcon({ status }: { status: TeamTaskState["status"] }) {
  if (status === "in_progress") return <HeartbeatDot className="size-3" />;
  if (status === "completed") return <CheckCircle className="size-3 text-emerald-500" />;
  if (status === "failed") return <XCircle className="text-destructive size-3" />;
  if (status === "blocked") return <Clock className="size-3 text-amber-500" />;
  if (status === "claimable") return <Circle className="text-muted-foreground size-3" />;
  return <Circle className="text-muted-foreground/40 size-3" />;
}

// ── Re-derive member display status from current task state ─────────
// Backend's team_status snapshot can leave "working" stale when an
// in-progress task subsequently completes (no WS event resets the
// cached field). Recompute from the source of truth on every render.

export function deriveMemberDisplayStatus(member: TeamMemberState, tasks: TeamTaskState[]): TeamMemberState["status"] {
  const hasInProgress = tasks.some((t) => t.assignedTo === member.id && t.status === "in_progress");
  if (hasInProgress) return "working";
  if (member.status === "working") return "idle";
  return member.status;
}

// ════════════════════════════════════════════════════════════════════
// Panel-specific atoms — not used by inline card.
// ════════════════════════════════════════════════════════════════════

// ── agentType → color tokens ─────────────────────────────────────────
// Deterministic so a given agentType wears the same hue across avatar,
// status pill, and assignee chips. Operators recognize "violet stripe =
// researcher's work" without reading the name.

interface AgentColorTokens {
  bg: string;
  fg: string;
  ring: string;
}

const COLOR_MAP: Record<string, AgentColorTokens> = {
  researcher: {
    bg: "bg-violet-500/15",
    fg: "text-violet-700 dark:text-violet-300",
    ring: "ring-violet-500/40",
  },
  writer: {
    bg: "bg-amber-500/15",
    fg: "text-amber-700 dark:text-amber-300",
    ring: "ring-amber-500/40",
  },
  reviewer: {
    bg: "bg-blue-500/15",
    fg: "text-blue-700 dark:text-blue-300",
    ring: "ring-blue-500/40",
  },
  coder: {
    bg: "bg-emerald-500/15",
    fg: "text-emerald-700 dark:text-emerald-300",
    ring: "ring-emerald-500/40",
  },
  lead: {
    bg: "bg-primary/15",
    fg: "text-primary",
    ring: "ring-primary/40",
  },
};

const FALLBACK_TOKENS: AgentColorTokens = {
  bg: "bg-zinc-500/15",
  fg: "text-zinc-700 dark:text-zinc-300",
  ring: "ring-zinc-500/40",
};

function getAgentColor(agentType: string): AgentColorTokens {
  return COLOR_MAP[agentType.toLowerCase()] ?? FALLBACK_TOKENS;
}

// ── Avatar ───────────────────────────────────────────────────────────

function MemberAvatar({
  name,
  agentType,
  size = "md",
  selected,
}: {
  name: string;
  agentType: string;
  size?: "sm" | "md" | "lg";
  selected?: boolean;
}) {
  // Resolve the actual Agent (by slug = agentType) so we can use the user's
  // uploaded avatar image. Built-in subagent types have no DB Agent row and
  // fall through to the agentType-tinted initial — same fallback shape as
  // when the image fails to load. React Query dedups the listAgents call
  // across N MemberAvatar instances, so calling the hook here is cheap.
  const { data: agents } = useAgentList();
  const agent = agents?.find((a) => a.slug === agentType);
  const avatarUrl = agent?.avatar ?? null;

  const c = getAgentColor(agentType);
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  return (
    <AvatarPrimitive.Root
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md font-medium",
        size === "sm" && "text-2xs size-5",
        size === "md" && "size-6 text-xs",
        size === "lg" && "size-9 text-sm",
        c.bg,
        c.fg,
        selected && cn("ring-offset-background ring-2 ring-offset-1", c.ring),
      )}
    >
      {avatarUrl && <AvatarPrimitive.Image src={avatarUrl} alt={name} className="size-full object-cover" />}
      {/* delayMs hides the initial-letter fallback while the (usually
          browser-cached) image is loading — without it, every remount on
          navigation flashes the initial for one frame before the image
          appears. 300ms is the threshold past which we DO want to show the
          fallback (genuinely slow / broken image). */}
      <AvatarPrimitive.Fallback delayMs={avatarUrl ? 300 : 0} className="flex size-full items-center justify-center">
        {initial}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

// ── Status pill ──────────────────────────────────────────────────────

function MemberStatusPill({ status, label }: { status: TeamMemberState["status"]; label: string }) {
  const cls =
    status === "working"
      ? "bg-blue-500/10 text-blue-600 dark:text-blue-400"
      : status === "done"
        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
        : status === "failed"
          ? "bg-destructive/10 text-destructive"
          : "bg-muted text-muted-foreground";

  return (
    <span
      className={cn("text-2xs inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-medium", cls)}
    >
      {status === "working" && <span className="size-1 animate-[var(--animate-heartbeat)] rounded-full bg-blue-500" />}
      {label}
    </span>
  );
}

// ── Selection state hook ─────────────────────────────────────────────
// Backed by team-store (NOT local panel state) so the chat-stream inline
// card can preselect a member when the user clicks one there, and the
// workspace panel mounts directly into that member's stream instead of
// the list view.

interface SelectionApi {
  selectedMemberId: string | undefined;
  selectTeam: () => void; // clear selection → fallback list view
  selectMember: (memberId: string) => void;
}

function useTeamSelectionApi(teamId: string): SelectionApi {
  const selectedMemberId = useSelectedMember(teamId);
  const { selectMember } = useTeamActions();
  return {
    selectedMemberId,
    selectTeam: () => selectMember(teamId, undefined),
    selectMember: (memberId) => selectMember(teamId, memberId),
  };
}

// ── Section label ────────────────────────────────────────────────────

// ════════════════════════════════════════════════════════════════════
// MAIN — TeamHeader (roster + progress) + TasksSection
// ════════════════════════════════════════════════════════════════════
// Single-column layout. The workspace panel is already narrow (~45% of
// window); a sidebar split would crush the content side. Instead:
//   - TeamHeader pins the team identity at top: roster avatars + progress.
//     Roster makes "this is who's on the team" the FIRST visual hit so the
//     panel reads as a team, not a task tracker.
//   - TasksSection is the body. Each task card shows the assignee's avatar
//     prominently on the left (the work is "done by a person", not "owned
//     by a chip"); working avatars wear a pulse ring for liveness.
//   - No dedicated MembersSection — every member is reachable via the
//     roster strip and via any task row's avatar.
//
// Lead is intentionally NOT surfaced here. Backend keeps a Lead member row
// for message bookkeeping (so team_send_message has a valid fromId), but it
// has no stream and no work product — surfacing it would just add noise.

// ── Task row inside a MemberCard ─────────────────────────────────────
// One line per task: status icon + title + subtext (resultSummary /
// failureReason / step counter / blocked hint). Display-only — the
// MemberCard wraps these as a single click target → MemberStreamPane.

function TaskRow({ task, steps, t }: { task: TeamTaskState; steps: number; t: TFn }) {
  let subText: string | undefined;
  let subCls = "text-muted-foreground";
  if (task.status === "completed") {
    subText = task.resultSummary;
  } else if (task.status === "failed") {
    subText = task.failureReason || t("taskFailedNoReason");
    subCls = "text-destructive/80";
  } else if (task.status === "blocked") {
    subText = t("taskBlockedHint");
  } else if (task.status === "in_progress") {
    subText = steps > 0 ? t("nowStepCounter", { count: steps }) : t("nowStarting");
  }

  return (
    <div className="flex items-start gap-2 leading-tight">
      <span className="mt-0.5 shrink-0">
        <TaskStatusIcon status={task.status} />
      </span>
      <div className="min-w-0 flex-1">
        <div
          className={cn("truncate text-xs", task.status === "completed" ? "text-muted-foreground" : "text-foreground")}
        >
          {task.title}
        </div>
        {/* line-clamp-1 (was 2) — long resultSummary / failureReason gets
            truncated here; full text is still readable in the drill-down
            MemberStreamPane / TaskFocusPane. */}
        {subText && <div className={cn("text-2xs truncate", subCls)}>{subText}</div>}
      </div>
    </div>
  );
}

// ── Member card (default-view primary unit) ──────────────────────────
// Media-object layout — avatar fixed on the left as a visual anchor, all
// text content flows down the right column:
//   header  →  name + status pill (pill right-aligned via ml-auto)
//   body    →  single task: title line + outcome line (result / progress /
//              failure / blocked hint)
//              multi task:  stacked TaskRow list (each row keeps its own
//              status icon + title/sub)
// Avatar uses `items-start` alignment so it pins to the top regardless of
// how tall the right column grows (matches Slack/Linear/GitHub message
// rows). Whole card is clickable → MemberStreamPane.

export function MemberCard({
  member,
  team,
  onSelect,
  t,
}: {
  member: TeamMemberState;
  team: TeamState;
  onSelect: () => void;
  t: TFn;
}) {
  const status = deriveMemberDisplayStatus(member, team.tasks);
  const tasks = team.tasks.filter((tt) => tt.assignedTo === member.id);
  const isWorking = status === "working";
  const steps = team.memberParts[member.id]?.length ?? 0;

  // Inline avatar resolution — card chrome handles the visual container,
  // so the avatar is bare (no bg, no rounded). Same pattern used to live
  // in TeamRosterChip; that chip is gone now.
  const { data: agents } = useAgentList();
  const agent = agents?.find((a) => a.slug === member.agentType);
  const avatarUrl = agent?.avatar ?? null;
  const initial = member.name.trim().charAt(0).toUpperCase() || "?";

  const singleTask = tasks.length === 1 ? tasks[0] : null;
  const multiTask = tasks.length > 1;

  return (
    <button
      type="button"
      onClick={onSelect}
      // cursor-pointer — MemberCard acts as a row/card nav trigger (drills
      // into MemberStreamPane), matches the project's "nav trigger row" cursor
      // exception over the default arrow-on-buttons rule.
      className="bg-card hover:bg-accent/30 flex w-full cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors"
    >
      {/* LEFT — avatar anchor, pinned to top */}
      <span className="relative shrink-0">
        <AvatarPrimitive.Root className="text-foreground flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md font-medium">
          {avatarUrl && <AvatarPrimitive.Image src={avatarUrl} alt={member.name} className="size-full object-cover" />}
          <AvatarPrimitive.Fallback
            delayMs={avatarUrl ? 300 : 0}
            className="text-foreground flex size-full items-center justify-center text-xs"
          >
            {initial}
          </AvatarPrimitive.Fallback>
        </AvatarPrimitive.Root>
        {isWorking && (
          <span
            aria-hidden
            className="pointer-events-none absolute -inset-0.5 animate-[var(--animate-heartbeat)] rounded-md ring-2 ring-blue-500/50"
          />
        )}
      </span>

      {/* RIGHT — text column. Compact header collapses "name + status" and
          "task title" into a single row ("name · title  [icon]") so the
          single-task common case is 2 lines instead of 3. Multi-task
          retains its stacked TaskRow list below the name.
          Status as bare icon (not pill): avatar heartbeat ring + subtext
          content already convey state; a colored bg pill on top would be
          the only saturated color island competing with the agentType-
          tinted avatar. Pill is preserved in MemberStreamPane (detail
          view) where it has space + no competing signals. */}
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-foreground truncate text-sm font-semibold">{member.name}</span>
          {singleTask && (
            <>
              <span className="text-muted-foreground/60 shrink-0 text-xs">·</span>
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{singleTask.title}</span>
            </>
          )}
          <span className="ml-auto shrink-0">
            <MemberStatusIcon status={status} />
          </span>
        </div>

        {singleTask && <MemberSubLine task={singleTask} steps={steps} t={t} />}

        {multiTask && (
          <div className="mt-1 space-y-1">
            {tasks.map((task) => (
              <TaskRow key={task.id} task={task} steps={steps} t={t} />
            ))}
          </div>
        )}
      </div>
    </button>
  );
}

// ── Outcome sub-line for the single-task case ─────────────────────────
// Shows resultSummary / failureReason / step counter / blocked hint
// depending on task status. Identical content rules to TaskRow's sub line,
// but rendered alone (no icon / no title) since the row above carries them.

function MemberSubLine({ task, steps, t }: { task: TeamTaskState; steps: number; t: TFn }) {
  let subText: string | undefined;
  let subCls = "text-muted-foreground";
  if (task.status === "completed") {
    subText = task.resultSummary;
  } else if (task.status === "failed") {
    subText = task.failureReason || t("taskFailedNoReason");
    subCls = "text-destructive/80";
  } else if (task.status === "blocked") {
    subText = t("taskBlockedHint");
  } else if (task.status === "in_progress") {
    subText = steps > 0 ? t("nowStepCounter", { count: steps }) : t("nowStarting");
  }
  if (!subText) return null;
  return <div className={cn("text-2xs mt-0.5 truncate", subCls)}>{subText}</div>;
}

// ════════════════════════════════════════════════════════════════════
// Detail pane — MemberStreamPane (replaces body on drill-down)
// ════════════════════════════════════════════════════════════════════

// ── Back button (drill-down → default list) ──────────────────────────
// Small chevron pill, reused by MemberStreamPane and TaskFocusPane.
// Single visual + interaction: always returns to api.selectTeam().

function BackButton({ onClick, label, className }: { onClick: () => void; label: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "text-muted-foreground hover:text-foreground hover:bg-accent/60 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors",
        className,
      )}
    >
      <ChevronLeft className="size-4" />
    </button>
  );
}

// ── Member stream pane ───────────────────────────────────────────────
// Header carries member identity + back button. Body is the live
// UIMessagePart feed using the same MessagePart renderer the chat uses.

function MemberStreamPane({
  member,
  team,
  api,
  t,
}: {
  member: TeamMemberState;
  team: TeamState;
  api: SelectionApi;
  t: TFn;
}) {
  const rawParts = team.memberParts[member.id] ?? [];
  const status = deriveMemberDisplayStatus(member, team.tasks);
  const memberTasks = team.tasks.filter((task) => task.assignedTo === member.id);
  const currentTask = member.currentTaskId
    ? team.tasks.find((tt) => tt.id === member.currentTaskId && tt.status === "in_progress")
    : undefined;
  const hasContent = memberTasks.length > 0 || rawParts.length > 0;

  // Run member parts through the same useAgentMessage pipeline the chat's
  // AgentMessageView uses — otherwise write_todos calls render as N
  // independent cards instead of merged groups with their text / tool
  // subparts collected, and the stage-chain dotted bridge between
  // narratives is missing. Member stream IS just an assistant-style
  // message, so the merging applies identically.
  const isStreaming = status === "working";
  const syntheticMessage = useMemo<ZapvolMessage>(
    () => ({
      id: member.id,
      role: "assistant",
      parts: rawParts as ZapvolMessagePart[],
    }),
    [member.id, rawParts],
  );
  const mergedParts = useAgentMessage(syntheticMessage, isStreaming);
  const chainStart = useMemo(() => findStageChainStart(mergedParts), [mergedParts]);
  const chainEnd = useMemo(() => findStageChainEnd(mergedParts), [mergedParts]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Member header — back button at left returns to default list view */}
      <div className="bg-card flex shrink-0 items-center gap-3 border-b px-3 py-2.5">
        <BackButton onClick={api.selectTeam} label={t("backToList")} />
        <MemberAvatar name={member.name} agentType={member.agentType} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-foreground truncate text-sm font-semibold">{member.name}</span>
            <span className="text-muted-foreground text-2xs font-mono">{member.agentType}</span>
            <MemberStatusPill status={status} label={t(`memberStatus.${status}`)} />
          </div>
          <div className="text-muted-foreground text-2xs mt-0.5 truncate">
            {currentTask ? (
              <>
                {t("workingOn")} <span className="text-foreground/80">{currentTask.title}</span>
              </>
            ) : (
              <>
                {rawParts.length} {t("steps")}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Stream body */}
      {!hasContent ? (
        <div className="text-muted-foreground/70 flex flex-1 items-center justify-center px-6 text-center text-xs">
          {t("noMemberActivity", { name: member.name })}
        </div>
      ) : (
        <MaskScrollArea className="min-h-0 flex-1 text-xs">
          <div className="flex flex-col gap-3 px-4 py-3">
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
            {rawParts.length > 0 && (
              <Message from="assistant">
                <div className="flex flex-col gap-1.5">
                  <MessageBody
                    parts={mergedParts}
                    chainStart={chainStart}
                    chainEnd={chainEnd}
                    role="assistant"
                    isStreaming={isStreaming}
                  />
                </div>
              </Message>
            )}
          </div>
        </MaskScrollArea>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// TeamPanelLayout — public entry, consumed by TeamCreateComponent
// ════════════════════════════════════════════════════════════════════

// Local typing for the i18n helper — full signature would need a generic
// against the team namespace, but the keys we use are all string-returning.
export type TFn = (key: string, vars?: Record<string, unknown>) => string;

export function TeamPanelLayout({ team }: { team: TeamState }) {
  const { t } = useTranslation("team");
  const api = useTeamSelectionApi(team.teamId);

  // Filter out Lead bookkeeping row — it has no stream / no work product.
  const members = team.members.filter((m) => m.agentType !== "lead");

  // Drill-down replaces the body entirely. Selection comes from the team
  // store — chat-stream inline can preselect a member, which lands the
  // workspace directly into that member's stream. If the selected member
  // no longer exists (cancelled / replanned), fall back to list view.
  if (api.selectedMemberId) {
    const m = members.find((mm) => mm.id === api.selectedMemberId);
    if (m) return <MemberStreamPane member={m} team={team} api={api} t={t as TFn} />;
  }

  // Fallback list view — used when no selection is set (e.g. workspace
  // navigated to via prev/next without going through a chat click). Same
  // member cards as the chat-stream inline shows; clicking one drills in.
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <MaskScrollArea className="min-h-0 flex-1">
        <div className="space-y-2 p-3">
          {members.length === 0 ? (
            <div className="text-muted-foreground/70 flex flex-col items-center justify-center gap-1 py-12 text-center">
              <div className="text-xs">{t("noTasksYet")}</div>
              <div className="text-muted-foreground/50 text-2xs">{t("leadPlanning")}</div>
            </div>
          ) : (
            members.map((m) => (
              <MemberCard key={m.id} member={m} team={team} onSelect={() => api.selectMember(m.id)} t={t as TFn} />
            ))
          )}
        </div>
      </MaskScrollArea>
    </div>
  );
}
