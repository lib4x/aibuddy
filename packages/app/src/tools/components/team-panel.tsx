"use client";

import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { isToolUIPart } from "ai";
import { CheckCircle, Circle, CircleOff, History, Lock, RotateCcw, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AppMessage, AppMessagePart } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Message, MessageContent } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { MessageBody } from "@/components/message/message-body";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useSelectedMember } from "@/stores/team-store";
import type { TeamMemberState, TeamState, TeamTaskState } from "@/stores/team-store";
import { iconForAgentType, memberTint } from "@/tools/member-identity";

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
      // Monochrome — shape (check) carries "done"; hue is reserved for failure
      // so the narrative stream stays single-color like its sibling tool rows.
      return <CheckCircle className="text-muted-foreground size-3" />;
    case "blocked":
      // Waiting on the DAG (idle + unsatisfied deps). Amber = attention, distinct
      // from failure red; the one non-monochrome liveness signal beside working.
      return <Lock className="text-warning size-3" />;
    case "failed":
      return <ShieldAlert className="text-destructive size-3" />;
    case "interrupted":
      return <CircleOff className="text-warning size-3" />;
    case "cancelled":
      return <CircleOff className="text-muted-foreground size-3" />;
    case "spawning":
    default:
      return <Circle className="text-muted-foreground/40 size-3" />;
  }
}

// ── Re-derive member display status from current task state ─────────
// Backend's team_status snapshot can leave "working" stale when an
// in-progress task subsequently completes (no WS event resets the
// cached field). Recompute from the source of truth on every render.

export function deriveMemberDisplayStatus(member: TeamMemberState, tasks: TeamTaskState[]): TeamMemberState["status"] {
  if (member.latestRunStatus === "running") return "working";
  const hasInProgress = tasks.some((t) => t.assignedTo === member.id && t.status === "in_progress");
  if (hasInProgress) return "working";
  if (member.status === "working") return "idle";
  return member.status;
}

// ── Blocked derivation (display-only) ────────────────────────────────
// The store has no "blocked" status — it's derived: an idle member whose declared
// upstream (dependsOn) isn't all done is waiting on the DAG, not merely idle.
// Surfaced as its own display state (amber lock) + a "waiting on X" hint so the
// roster explains WHY a member hasn't started.

export type MemberDisplayStatus = TeamMemberState["status"] | "blocked" | "interrupted";

// The member's unsatisfied upstream: each dependency (by name) not yet done, with
// its own live display status. A blocker whose status is "failed" is the high-
// signal case — the dependent may never unlock. Empty when no upstream / all done.
export function memberBlockers(
  member: TeamMemberState,
  team: TeamState,
): { name: string; status: TeamMemberState["status"] }[] {
  const deps = member.dependsOn;
  if (!deps || deps.length === 0) return [];
  const out: { name: string; status: TeamMemberState["status"] }[] = [];
  for (const name of deps) {
    const dep = team.members.find((m) => m.name === name);
    if (!dep) continue;
    const status = deriveMemberDisplayStatus(dep, team.tasks);
    if (status !== "done") out.push({ name, status });
  }
  return out;
}

// Display status incl. "blocked": idle + unsatisfied deps → blocked. All other
// states (working / done / failed / spawning) pass through unchanged.
export function deriveMemberDisplay(member: TeamMemberState, team: TeamState): MemberDisplayStatus {
  const base = deriveMemberDisplayStatus(member, team.tasks);
  if (base === "idle" && member.latestRunStatus === "interrupted") return "interrupted";
  if (base === "idle" && memberBlockers(member, team).length > 0) return "blocked";
  return base;
}

// ── Tool-use count (roster row right-side metric) ───────────────────
// The CLI's "24 tool uses" maps to tool-call parts, NOT raw part count —
// the assembled stream also carries text / reasoning / step-start parts
// that aren't "actions". Counting tool parts keeps the number meaningful.

function countToolUses(parts: unknown[]): number {
  let n = 0;
  for (const p of parts) if (isToolUIPart(p as AppMessagePart)) n++;
  return n;
}

// Compact token formatting (128700 → "128.7K", 1_200_000 → "1.2M") — matches
// the CLI's "128.7k tokens" density. Module-level so it's constructed once.
const TOKEN_FORMAT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

// ════════════════════════════════════════════════════════════════════
// MAIN — MemberRosterRow
// ════════════════════════════════════════════════════════════════════
// CLI-faithful roster: the inline expanded list reads like Claude Code's
// "Running N agents…" tree — one dense row per member. No aggregate strip:
// with ≤8 fully-visible rows (each carrying its own status glyph + metrics),
// the rows ARE the overview, so a re-aggregated counts band was redundant.
//
// Coordinator is intentionally NOT surfaced here. Backend keeps a Coordinator member row
// for message bookkeeping (so team_send_message has a valid fromId), but it
// has no stream and no work product — surfacing it would just add noise.

// Join member names for the "waits on X" relation — cap at 2 then "+N".
function joinDependsOn(names: string[], max = 2): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

// ── Member status badge (roster row right-column, top) ───────────────
// Word + glyph, color reserved for the states that need attention: working
// gets the live heartbeat, failed gets destructive. done/idle recede (muted).
// spawning shimmers — it's the pre-stream placeholder with no metrics yet.

export function MemberStatusBadge({ status }: { status: MemberDisplayStatus }) {
  const { t } = useTranslation("team");
  if (status === "blocked") {
    return (
      <span className="text-warning text-2xs inline-flex items-center gap-1 font-medium">
        <Lock className="size-3" />
        {t("memberStatus.blocked")}
      </span>
    );
  }
  if (status === "working") {
    return (
      <span className="text-foreground/80 text-2xs inline-flex items-center gap-1 font-medium">
        <HeartbeatDot className="size-3" />
        {t("memberStatus.working")}
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="text-destructive text-2xs inline-flex items-center gap-1 font-medium">
        <ShieldAlert className="size-3" />
        {t("memberStatus.failed")}
      </span>
    );
  }
  if (status === "interrupted") {
    return (
      <span className="text-warning text-2xs inline-flex items-center gap-1 font-medium">
        <CircleOff className="size-3" />
        {t("memberStatus.interrupted")}
      </span>
    );
  }
  if (status === "cancelled") {
    return (
      <span className="text-muted-foreground text-2xs inline-flex items-center gap-1">
        <CircleOff className="size-3" />
        {t("memberStatus.cancelled")}
      </span>
    );
  }
  if (status === "done") {
    return (
      <span className="text-muted-foreground text-2xs inline-flex items-center gap-1">
        <CheckCircle className="size-3" />
        {t("memberStatus.done")}
      </span>
    );
  }
  if (status === "spawning") {
    return <Shimmer className="text-2xs">{t("memberStatus.spawning")}</Shimmer>;
  }
  return (
    <span className="text-muted-foreground/70 text-2xs inline-flex items-center gap-1">
      <Circle className="size-3" />
      {t("memberStatus.idle")}
    </span>
  );
}

// ════════════════════════════════════════════════════════════════════
// MemberCard — the two-line member row (shared presentational unit)
// ════════════════════════════════════════════════════════════════════
// A team member is an entity (a running agent), not an action — so the card
// departs from the monochrome tool-row register and carries labeled fields:
//   [role icon·tinted]  name   agentType: …            status badge
//                       task: …                        steps·tools·tokens
//
// LEFT  = identity: a per-role lucide icon tinted by roster index, plus name +
//         "agentType: …" on line 1 and "task: …" on line 2. RIGHT = liveness:
//         status badge over runtime metrics (or, when blocked, the upstream it
//         waits on). The dependency SHAPE is carried by the roster's wave
//         grouping, not a per-card line. Fields are plain labeled text — no
//         chip, no border.
//
// `onSelect` makes the card a nav trigger (drills into MemberStreamPane) — the
// project's documented exception to the no-arrow-on-buttons rule. Spawning
// cards (no stream yet) omit it and render as a non-interactive div.

export function MemberCard({
  index,
  name,
  agentType,
  avatar,
  taskTitle,
  status,
  blockers,
  steps = 0,
  uses = 0,
  tokens = 0,
  moreCount = 0,
  onSelect,
}: {
  index: number;
  name: string;
  agentType: string;
  /** The agent's avatar URL (resolved from agentType → agent slug). When present
   *  it replaces the role icon; null/undefined falls back to the tinted glyph. */
  avatar?: string | null;
  taskTitle?: string;
  status: MemberDisplayStatus;
  /** Unsatisfied upstream (name + live status), shown only when status === "blocked".
   *  A failed blocker renders red — it flags the dependent may never unlock. */
  blockers?: { name: string; status: TeamMemberState["status"] }[];
  steps?: number;
  uses?: number;
  tokens?: number;
  moreCount?: number;
  onSelect?: () => void;
}) {
  const { t } = useTranslation("team");
  const tint = memberTint(index);
  const Icon = iconForAgentType(agentType);
  const hasMetrics = steps > 0 || uses > 0 || tokens > 0 || moreCount > 0;

  const inner = (
    <>
      {/* LEFT — identity glyph: the agent's real avatar when its agentType
          resolves to an agent with one, else the per-role lucide icon tinted by
          roster index. Pure identity — status lives only in the right column
          (no glyph status-dot; it duplicated the right-column badge). */}
      <span className="relative mt-px shrink-0">
        {avatar ? (
          <AgentAvatar avatar={avatar} name={name} size="sm" shape="square" />
        ) : (
          <span className={cn("flex size-6 items-center justify-center rounded-md", tint.bg)}>
            <Icon className={cn("size-3.5", tint.icon)} />
          </span>
        )}
      </span>

      {/* MIDDLE — identity + assignment, each field on its own line. Fields are
          plain labeled text ("agentType: …" / "task: …"), no chip/border — the
          label IS the structure, and the fixed-width icon slot keeps every
          row's body left edge aligned. The dependency is a STRUCTURAL fact (its
          task depends on X), not a live status — so it reads "depends on X" and
          stays shown regardless of whether the member is waiting / working /
          done. */}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-foreground shrink-0 text-xs font-semibold">{name}</span>
          <span className="text-muted-foreground/80 text-2xs truncate font-mono">
            {t("agentTypeLabel", { type: agentType })}
          </span>
        </div>
        {taskTitle && (
          <div className="text-muted-foreground text-2xs mt-0.5 truncate">
            <span className="text-muted-foreground/50">{t("taskLabel")} </span>
            {taskTitle}
          </div>
        )}
      </div>

      {/* RIGHT — liveness: status badge over runtime metrics. A blocked member has
          no metrics yet, so its slot instead names the upstream it waits on (a
          failed upstream in red). Zero metrics are omitted (no "0 tools"). */}
      <div className="flex shrink-0 flex-col items-end gap-1 pt-px">
        <MemberStatusBadge status={status} />
        {status === "blocked" && blockers && blockers.length > 0 ? (
          <span className="text-muted-foreground/80 text-2xs">
            <span className="text-muted-foreground/50">{t("waitingLabel")} </span>
            {blockers.map((b, i) => (
              <Fragment key={b.name}>
                {i > 0 && <span className="text-muted-foreground/40"> · </span>}
                <span className={b.status === "failed" ? "text-destructive" : undefined}>{b.name}</span>
              </Fragment>
            ))}
          </span>
        ) : (
          hasMetrics && (
            <span className="text-muted-foreground/80 text-2xs flex items-center gap-1.5 tabular-nums">
              {steps > 0 && <span>{t("stepCount", { count: steps })}</span>}
              {uses > 0 && <span>{t("toolUses", { count: uses })}</span>}
              {tokens > 0 && <span>{t("tokens", { value: TOKEN_FORMAT.format(tokens) })}</span>}
              {moreCount > 0 && <span>{t("moreCount", { count: moreCount })}</span>}
            </span>
          )
        )}
      </div>
    </>
  );

  // Each member is its own soft-filled block (no border, per the roster's
  // borderless register) so members read as distinct cards rather than a flat
  // list. Clickable rows deepen the fill on hover to signal the nav affordance.
  const className = cn(
    "flex w-full items-start gap-2.5 rounded-md bg-muted px-2.5 py-2 text-left transition-colors",
    onSelect && "hover:bg-accent cursor-pointer",
  );

  return onSelect ? (
    <button type="button" onClick={onSelect} className={className}>
      {inner}
    </button>
  ) : (
    <div className={className}>{inner}</div>
  );
}

// ── Member roster row (default-view primary unit) ────────────────────
// Smart wrapper: derives live status + task title + runtime metrics from the
// team state, then renders the shared MemberCard. Whole row drills into
// MemberStreamPane.

export function MemberRosterRow({
  member,
  team,
  index,
  avatar,
  onSelect,
}: {
  member: TeamMemberState;
  team: TeamState;
  index: number;
  avatar?: string | null;
  onSelect: () => void;
}) {
  const status = deriveMemberDisplay(member, team);
  const blockers = status === "blocked" ? memberBlockers(member, team) : undefined;
  const tasks = team.tasks.filter((tt) => tt.assignedTo === member.id);

  const task = tasks.find((tt) => tt.status === "in_progress") ?? tasks[0];
  // Title falls back to the member's seeded `taskTitle` (from team_create
  // output) so the row reads `name · task` before the snapshot loads `tasks`.
  const taskTitle = task?.title ?? member.taskTitle;
  const moreCount = tasks.length > 1 ? tasks.length - 1 : 0;

  return (
    <MemberCard
      index={index}
      name={member.name}
      agentType={member.agentType}
      avatar={avatar}
      taskTitle={taskTitle}
      status={status}
      blockers={blockers}
      steps={member.stepCount ?? 0}
      uses={countToolUses(team.memberParts[member.id] ?? [])}
      tokens={member.totalTokens ?? 0}
      moreCount={moreCount}
      onSelect={onSelect}
    />
  );
}

// ════════════════════════════════════════════════════════════════════
// Waves — topological batching of the roster by dependency depth
// ════════════════════════════════════════════════════════════════════
// team_create declares a DAG (member.dependsOn). Flat "depends on X" labels
// scattered per card don't show the execution SHAPE — who runs in parallel,
// what unlocks next. Waves group members by layer (0 = no deps, N = 1 + max
// upstream layer) so the roster reads as parallel batches in sequence. Pure
// over the member list; cycle-safe; tolerant of dangling dep names.

// Minimal shape computeWaves / WaveList operate on — satisfied by both the live
// TeamMemberState and the planning-phase pseudo-member built from team_create input.
export interface WaveMember {
  id: string;
  name: string;
  dependsOn?: string[];
}

export function computeWaves<T extends WaveMember>(members: T[]): { gate: string[]; members: T[] }[] {
  const byName = new Map(members.map((m) => [m.name, m]));
  const layer = new Map<string, number>();
  const visiting = new Set<string>();
  const layerOf = (m: T): number => {
    const cached = layer.get(m.id);
    if (cached != null) return cached;
    const deps = (m.dependsOn ?? []).map((n) => byName.get(n)).filter((d): d is T => Boolean(d));
    // No deps, or a dependency cycle (re-entry) → floor at layer 0.
    if (deps.length === 0 || visiting.has(m.id)) {
      layer.set(m.id, 0);
      return 0;
    }
    visiting.add(m.id);
    const l = 1 + Math.max(...deps.map(layerOf));
    visiting.delete(m.id);
    layer.set(m.id, l);
    return l;
  };
  const buckets = new Map<number, T[]>();
  for (const m of members) {
    const l = layerOf(m);
    const b = buckets.get(l);
    if (b) b.push(m);
    else buckets.set(l, [m]);
  }
  return [...buckets.keys()]
    .sort((a, b) => a - b)
    .map((l) => {
      const ms = buckets.get(l)!;
      const gate = [...new Set(ms.flatMap((m) => m.dependsOn ?? []).filter((n) => byName.has(n)))];
      return { gate, members: ms };
    });
}

// One wave's divider: batch number + the gate that unlocks it ("after Nova, Sage")
// or "starts now" for the first wave. A thin rule fills the row.
function WaveHeader({ index, gate }: { index: number; gate: string[] }) {
  const { t } = useTranslation("team");
  const label = gate.length === 0 ? t("waveStart") : t("waveAfter", { names: joinDependsOn(gate) });
  return (
    <div className="flex items-center gap-2 px-1 pt-2 pb-1">
      <span className="bg-muted text-muted-foreground text-2xs flex size-4 items-center justify-center rounded font-semibold tabular-nums">
        {index + 1}
      </span>
      <span className="text-muted-foreground/70 text-2xs truncate whitespace-nowrap">{label}</span>
      <span className="bg-border/60 h-px flex-1" />
    </div>
  );
}

// Renders members grouped into dependency waves. Single-wave teams (no declared
// deps) skip the headers entirely — a flat roster, no ceremony. `renderMember`
// receives the member's ORIGINAL-order index so per-role tint colors stay stable
// regardless of wave regrouping.
export function WaveList<T extends WaveMember>({
  members,
  renderMember,
}: {
  members: T[];
  renderMember: (member: T, index: number) => ReactNode;
}) {
  const waves = useMemo(() => computeWaves(members), [members]);
  const indexOf = useMemo(() => new Map(members.map((m, i) => [m.id, i])), [members]);
  if (waves.length <= 1) {
    return <div className="space-y-1">{members.map((m) => renderMember(m, indexOf.get(m.id) ?? 0))}</div>;
  }
  return (
    <div className="space-y-1">
      {waves.map((wave, wi) => (
        <div key={wi} className="space-y-1">
          <WaveHeader index={wi} gate={wave.gate} />
          {wave.members.map((m) => renderMember(m, indexOf.get(m.id) ?? 0))}
        </div>
      ))}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════
// Detail pane — MemberStreamPane (the entire panel body)
// ════════════════════════════════════════════════════════════════════
// The panel is single-purpose: ONE member's full stream. There is no
// "back to team" — the roster lives in the chat-stream inline card, which
// IS the member switcher (clicking another row repoints the panel via
// selectMember). So no back button, no list view here.

// ── Member stream pane ───────────────────────────────────────────────
// Header carries member identity. Body is the live UIMessagePart feed
// using the same MessagePart renderer the chat uses.

function MemberStreamPane({ member, team, t }: { member: TeamMemberState; team: TeamState; t: TFn }) {
  const rawParts = team.memberParts[member.id] ?? [];
  const status = deriveMemberDisplayStatus(member, team.tasks);
  const memberTasks = team.tasks.filter((task) => task.assignedTo === member.id);
  const hasContent = memberTasks.length > 0 || rawParts.length > 0;

  // Run member parts through the same useAgentMessage pipeline the chat's
  // AgentMessageView uses — otherwise write_todos calls render as N
  // independent cards instead of merged groups with their text / tool
  // subparts collected, and the stage-chain dotted bridge between
  // narratives is missing. Member stream IS just an assistant-style
  // message, so the merging applies identically.
  const isStreaming = status === "working";
  const syntheticMessage = useMemo<AppMessage>(
    () => ({
      id: member.id,
      role: "assistant",
      parts: rawParts as AppMessagePart[],
    }),
    [member.id, rawParts],
  );
  const mergedParts = useAgentMessage(syntheticMessage, isStreaming);
  const chainStart = useMemo(() => findStageChainStart(mergedParts), [mergedParts]);
  // syntheticMessage 无 metadata（finishReason 恒 undefined）→ terminal 即「非活跃流」，
  // 与 useAgentMessage 内部 terminal 判定一致（末阶段仍 in_progress 时也收口交付文本）。
  const chainEnd = useMemo(() => findStageChainEnd(mergedParts, !isStreaming), [mergedParts, isStreaming]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* No in-body header — the member's identity (agent · task) is projected
          into the workspace header by TeamCreateComponent (MemberHeaderContent).
          The panel is a single focused stream. */}
      {!hasContent ? (
        <div className="text-muted-foreground/70 flex flex-1 items-center justify-center px-6 text-center text-sm">
          {t("noMemberActivity", { name: member.name })}
        </div>
      ) : (
        <MaskScrollArea className="min-h-0 flex-1 text-sm">
          <div className="flex flex-col gap-3 px-4 py-3">
            {memberTasks.map((task) => (
              <Message from="user" key={task.id}>
                <MessageContent>
                  <div className="flex items-center gap-2 leading-snug font-medium">
                    <span>{task.title}</span>
                    <span className="text-muted-foreground text-2xs font-normal tabular-nums">
                      {t("taskRevision", { revision: task.revision })}
                    </span>
                  </div>
                  {task.status === "stale" && (
                    <div className="text-warning mt-1.5 flex items-center gap-1.5 text-xs">
                      <RotateCcw className="size-3.5" />
                      {t("taskStale")}
                    </div>
                  )}
                  {task.revisionInstruction && (
                    <div className="bg-muted text-muted-foreground mt-2 rounded-md px-2.5 py-2 text-xs whitespace-pre-wrap">
                      {task.revisionInstruction}
                    </div>
                  )}
                  {task.prompt && (
                    <div className="text-muted-foreground/90 mt-1.5 line-clamp-6 text-sm whitespace-pre-wrap">
                      {task.prompt}
                    </div>
                  )}
                  {task.deliveries && task.deliveries.length > 0 && (
                    <div className="border-border/60 mt-2 space-y-1.5 border-t pt-2">
                      <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
                        <History className="size-3.5" />
                        {t("deliveryHistory")}
                      </div>
                      {task.deliveries.map((delivery) => (
                        <div key={delivery.revision} className="text-muted-foreground text-xs">
                          <span className="text-foreground/80 font-medium">
                            {t("taskRevision", { revision: delivery.revision })}
                          </span>
                          <span className="text-muted-foreground/50"> · </span>
                          {delivery.summary}
                        </div>
                      ))}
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
                    enableProcessFold={false}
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

// Resolve the ONE member the panel shows: explicit selection → a working
// member → first non-coordinator. Shared by the body (TeamPanelLayout) and the
// workspace header (TeamCreateComponent) so they never disagree.
export function pickPanelMember(team: TeamState, selectedMemberId: string | undefined): TeamMemberState | undefined {
  const members = team.members.filter((m) => m.agentType !== "coordinator");
  return (
    members.find((m) => m.id === selectedMemberId) ??
    members.find((m) => deriveMemberDisplayStatus(m, team.tasks) === "working") ??
    members[0]
  );
}

// Member identity for the workspace header — "who · doing what task": just the
// member name + task title (falls back to the seeded taskTitle before the
// snapshot loads tasks). No status glyph (would clash with the tool's leading
// icon) and no agentType (redundant with the name).
export function MemberHeaderContent({ member, team }: { member: TeamMemberState; team: TeamState }) {
  const tasks = team.tasks.filter((tt) => tt.assignedTo === member.id);
  const task = tasks.find((tt) => tt.status === "in_progress") ?? tasks[0];
  const taskTitle = task?.title ?? member.taskTitle;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="text-foreground shrink-0 text-sm font-semibold">{member.name}</span>
      {taskTitle && (
        <>
          <span className="text-muted-foreground/40 shrink-0 text-xs">·</span>
          <span className="text-muted-foreground min-w-0 truncate text-xs">{taskTitle}</span>
        </>
      )}
    </span>
  );
}

// Member execution stats for the workspace footer — the quantitative summary
// of "how much" (steps · tools · tokens), mirroring the roster row's right
// side. Zero metrics are omitted; when none yet, the member's status word
// stands in so the footer isn't empty. Makes the panel self-contained:
// header = who · task, body = stream, footer = stats.
export function MemberFooterStats({ member, team }: { member: TeamMemberState; team: TeamState }) {
  const { t } = useTranslation("team");
  const status = deriveMemberDisplayStatus(member, team.tasks);
  const steps = member.stepCount ?? 0;
  const uses = countToolUses(team.memberParts[member.id] ?? []);
  const tokens = member.totalTokens ?? 0;
  const hasMetrics = steps > 0 || uses > 0 || tokens > 0;

  return (
    <span className="flex items-center gap-2 tabular-nums">
      {status === "working" && <HeartbeatDot className="size-3" />}
      {hasMetrics ? (
        <>
          {steps > 0 && <span>{t("stepCount", { count: steps })}</span>}
          {uses > 0 && <span>{t("toolUses", { count: uses })}</span>}
          {tokens > 0 && <span>{t("tokens", { value: TOKEN_FORMAT.format(tokens) })}</span>}
        </>
      ) : (
        <span>{t(`memberStatus.${status}`)}</span>
      )}
    </span>
  );
}

export function TeamPanelLayout({ team }: { team: TeamState }) {
  const { t } = useTranslation("team");
  const selectedMemberId = useSelectedMember(team.teamId);
  const target = pickPanelMember(team, selectedMemberId);

  if (!target) {
    // No members yet (still spawning / Coordinator planning) — light empty state.
    return (
      <div className="text-muted-foreground/70 flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
        <div className="text-xs">{t("noTasksYet")}</div>
        <div className="text-muted-foreground/50 text-2xs">{t("coordinatorPlanning")}</div>
      </div>
    );
  }

  // Member-only body: identity (agent · task) is in the workspace header, the
  // team aggregate lives in the inline roster — so the panel is one focused
  // stream, with no pulse strip and no in-body member header.
  return <MemberStreamPane member={target} team={team} t={t as TFn} />;
}
