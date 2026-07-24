"use client";

import { useEffect, useMemo, useRef } from "react";
import { AlertTriangle, Ban, Check, CheckCircle, Goal } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { TeamCreateInput, TeamCreateOutput } from "@zapvol/common/tools/team.tool";

import { cn, getToolStatus } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  ToolBarHeader,
  ToolContent,
  ToolHeaderAgent,
  ToolRoot,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { useAgentList } from "@/hooks/queries/use-agent";
import { seedTeamFromOutput, useTeamHydration } from "@/hooks/use-team-hydration";
import { useSelectedMember, useTeamActions, useTeamState } from "@/stores/team-store";
import { useToolActions } from "@/stores/tool-store";
import { iconForAgentType, memberTint } from "@/tools/member-identity";

import {
  computeWaves,
  deriveMemberDisplay,
  HeartbeatDot,
  MemberFooterStats,
  MemberHeaderContent,
  MemberStatusBadge,
  MemberStatusIcon,
  pickPanelMember,
  RelativeTime,
  TeamPanelLayout,
  type MemberDisplayStatus,
} from "./team-panel";

// ── Spawning card (initial, before output) — panel use only ──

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
        // Borderless soft fill in the member-row register — a spawning placeholder is an inner row,
        // not an outer card, so it carries NO border and doesn't depend on the card-skin (the bug we
        // fixed). Fill is lighter than the live MemberCard's bg-muted so it reads as "not yet active"
        // and keeps the inner avatar circle (bg-muted) legible on top.
        "relative overflow-hidden rounded-md px-3 py-2.5",
        "bg-muted/30",
        "animate-pulse",
      )}
      style={{ animationDelay: `${index * 200}ms` }}
    >
      <div className="via-muted-foreground/10 absolute inset-0 animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent to-transparent" />
      <div className="relative flex items-center gap-2.5">
        <div className="bg-muted flex size-7 items-center justify-center rounded-md">
          <HeartbeatDot />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-foreground truncate text-xs font-medium">{name}</div>
          <div className="text-muted-foreground text-2xs truncate font-mono">{agentType}</div>
        </div>
        <Shimmer className="text-2xs">{spawningLabel}</Shimmer>
      </div>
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

  const toolCallId = (part as unknown as { toolCallId?: string }).toolCallId;

  // Eager seed + snapshot fetch. Opening the workspace IS the signal that
  // fresh data is wanted — no expand-gating like the inline.
  useTeamHydration({ enabled: Boolean(output), output, toolCallId });

  const liveState = useTeamState(teamId);
  const selectedMemberId = useSelectedMember(teamId);

  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");
  const isActive = liveState?.status === "active";
  const isAborted = liveState?.status === "aborted";

  // The panel is member-focused: project the selected member's identity
  // (agent · task) into the workspace header, NOT the team name. Falls back to
  // the team name only while spawning / before any member resolves.
  const panelMember = liveState ? pickPanelMember(liveState, selectedMemberId) : undefined;

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        {liveState && panelMember ? (
          <MemberHeaderContent member={panelMember} team={liveState} />
        ) : (
          <ToolHeaderAgent title={teamName} />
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
          // stretch mode → TeamPanelLayout owns the entire content area:
          // left rail (Coordinator + roster + ledger) + right detail pane that
          // switches between team overview / member stream / task focus.
          <TeamPanelLayout team={liveState} />
        ) : output ? (
          /* Fallback if store hasn't hydrated yet */
          <div className="space-y-1 px-3 py-2">
            {output.members.map((m) => (
              <div key={m.id} className="flex items-center gap-2 rounded px-2 py-1 text-xs">
                <MemberStatusIcon status={m.status} />
                <span className="font-medium">{m.name}</span>
                <span className="text-muted-foreground text-2xs font-mono">{m.agentType}</span>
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
        ) : liveState && panelMember ? (
          // Member-focused footer: the selected member's execution stats
          // (steps · tools · tokens), matching the member-focused header.
          <MemberFooterStats member={panelMember} team={liveState} />
        ) : liveState ? (
          // No member resolved (e.g. still spawning rows) — team liveness.
          <span className="flex items-center gap-1.5">
            {isActive ? (
              <HeartbeatDot />
            ) : isAborted ? (
              <Ban className="text-muted-foreground size-3" />
            ) : (
              <CheckCircle className="text-muted-foreground size-3" />
            )}
            {isActive ? t("memberStatus.working") : isAborted ? t("teamDissolved") : t("teamReady")}
            <span className="text-muted-foreground/40">·</span>
            <RelativeTime at={liveState.lastActivityAt} />
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <CheckCircle className="text-muted-foreground size-3" />
            {t("teamReady")}
          </span>
        )}
      </ToolStatusBar>
    </ToolRoot>
  );
}

// ════════════════════════════════════════════════════════════════════
// Inline Component — the dispatcher's routing decision card
// ════════════════════════════════════════════════════════════════════
// team_create is the coordinator's routing act: "here's how I read the request,
// how I split it, who gets what, and how far it's gotten". The inline renders that
// as a plan map — NOT a per-member monitor; each member's own work streams as its
// timeline message, and the full transcript lives in the workspace panel.
//
// Three parts, matching the design:
//   • headline  — dispatch glyph + recognized intent (user's language) + N/M progress
//   • plan line — derived from the DAG: N subtasks · parallel / dependency-ordered
//   • wave DAG  — topological waves down a spine; each gate names what unlocks it and
//                 lights up queued → running → done; rows drill into a member's stream
// The design's accent is adapted to the app's monochrome identity (primary-tinted
// glyph + foreground fills, semantic color reserved for warning/failure), per the
// avatar/chrome conventions.

interface Assignment {
  id: string;
  name: string;
  agentType: string;
  title?: string;
  dependsOn?: string[];
  status: MemberDisplayStatus;
}

// Join names for gate / plan-line labels — cap at 2 then "+N".
function joinNames(names: string[], max = 2): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

// A wave folds its members' statuses: all done → done; any working → now; else queued.
function waveStatusOf(members: Assignment[]): "done" | "now" | "queued" {
  if (members.length > 0 && members.every((a) => a.status === "done")) return "done";
  if (members.some((a) => a.status === "working")) return "now";
  return "queued";
}

// One plan row inside a wave — [assignee glyph] task · assignee · status. Clickable
// rows drill into that member's full stream in the workspace panel (the project's
// documented arrow-on-nav exception); planning-phase rows are non-interactive.
function PlanRow({
  a,
  index,
  avatar,
  onSelect,
}: {
  a: Assignment;
  index: number;
  avatar?: string | null;
  onSelect?: () => void;
}) {
  const tint = memberTint(index);
  const Icon = iconForAgentType(a.agentType);
  const inner = (
    <>
      <span className="shrink-0">
        {avatar ? (
          <AgentAvatar avatar={avatar} name={a.name} size="default" shape="square" />
        ) : (
          <span className={cn("flex size-8 items-center justify-center rounded-sm", tint.bg)}>
            <Icon className={cn("size-4", tint.icon)} />
          </span>
        )}
      </span>
      {/* Two-line identity: name on top (primary), task title below (supporting).
          The avatar is sized (size-8 ≈ 32px) to span both lines, so member = one
          block. items-center on the row keeps the avatar + status badge vertically
          centered against the two-line text. */}
      <div className="min-w-0 flex-1">
        <div className="text-foreground truncate text-xs font-medium">{a.name}</div>
        {a.title && <div className="text-muted-foreground/70 text-2xs truncate leading-snug">{a.title}</div>}
      </div>
      <MemberStatusBadge status={a.status} />
    </>
  );
  const className = cn(
    // Natural list rows — NO resting fill. The card is already an elevated surface;
    // stacking filled bg-muted boxes on it reads as "boxes in a box". Members float
    // on the card as a clean list; interaction (drill-in) surfaces via hover fill.
    // w-full is load-bearing: a clickable PlanRow renders as <button>, and a form
    // control shrinks to fit its content even as a block-level flex box — without
    // this the rows collapse to ragged content-widths the moment the team goes live.
    "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors",
    // The working member gets a faint primary wash so the eye lands on what's
    // happening now — the one meaningful emphasis in an otherwise monochrome list.
    a.status === "working" && "bg-primary/5",
    onSelect && "hover:bg-muted cursor-pointer",
  );
  return onSelect ? (
    <button type="button" onClick={onSelect} className={className}>
      {inner}
    </button>
  ) : (
    <div className={className}>{inner}</div>
  );
}

// Best-effort pull one top-level string field out of a (possibly malformed) raw
// input string. team_create fails hard when the model emits invalid JSON (an
// unescaped quote inside a long prompt is the classic culprit), so `part.input`
// is undefined — but the early, simple fields (`intent`, `name`) parse cleanly
// with a tolerant regex even when a later member's prompt broke the document.
// Lets the error card name WHAT the coordinator was trying to build.
function salvageField(raw: string | undefined, field: string): string | undefined {
  if (!raw) return undefined;
  const m = raw.match(new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
  if (!m) return undefined;
  // m[1] is the RAW JSON string body with escapes intact (\n, \", \\). Decode it by
  // re-parsing as a JSON string so the error card shows readable text, not literal
  // backslash sequences. Falls back to the raw capture if it somehow won't parse.
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return m[1];
  }
}

// Failed team_create — invalid tool input (or a denied call). Do NOT fall through
// to the "planning" heartbeat: a permanent fake spinner reads as "still working"
// when the action actually failed. Render a calm, non-alarming card instead — the
// coordinator almost always re-plans and retries, so this is usually a transient
// hiccup that self-heals, and screaming red would litter a successful run's
// history. Names the attempted intent (salvaged from rawInput) for context; the
// raw parser stack stays out of the channel (dev-facing, visible in admin).
function TeamCreateErrorCard({ part }: ToolComponentProps<TeamCreateOutput>) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
  const rawInput = "rawInput" in part ? (part as unknown as { rawInput?: string }).rawInput : undefined;
  const intent = input?.intent ?? salvageField(rawInput, "intent") ?? input?.name ?? salvageField(rawInput, "name");
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <div className="surface-elevated flex items-start gap-2.5 rounded-lg px-3 py-2.5">
        <AlertTriangle className="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-foreground text-sm font-medium">{t("createFailed")}</div>
          {intent && <div className="text-muted-foreground mt-0.5 truncate text-xs">{intent}</div>}
          <div className="text-muted-foreground/70 mt-1 text-xs leading-snug">{t("createFailedReason")}</div>
        </div>
      </div>
    </div>
  );
}

export function TeamCreateInline({ part }: ToolComponentProps<TeamCreateOutput>) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
  const output = part.output;
  const teamId = output?.teamId;
  const toolCallId = part.toolCallId;
  const { isPending } = getToolStatus(part);

  const { selectMember } = useTeamActions();
  const { setActiveToolCallId } = useToolActions();

  // Subscribe to live state — resolves real member ids/titles for drill-in.
  const liveState = useTeamState(teamId);
  // Recognized intent (routing headline) — the coordinator's one-line reading of
  // the request, written in the user's language. Present during planning (input)
  // and after (output).
  const intent = output?.intent ?? input?.intent;

  // Seed the store ONCE when the tool completes in-session so later WS
  // team:state-update events have a target and the card goes live.
  const wasPendingRef = useRef(isPending);
  useEffect(() => {
    const justCompleted = wasPendingRef.current && !isPending;
    wasPendingRef.current = isPending;
    if (justCompleted && output) seedTeamFromOutput({ output, toolCallId });
  }, [isPending, output, toolCallId]);

  // Hydrate the live snapshot so member ids/titles resolve (chip drill-in).
  useTeamHydration({ enabled: Boolean(output), output, toolCallId });

  // Resolve each assignee's avatar. agentType IS the agent slug — looked up in
  // the cached app-wide agents list. No avatar → tinted role-icon fallback.
  const { data: agents } = useAgentList();
  const avatarBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents ?? []) if (a.avatar) map.set(a.slug, a.avatar);
    return map;
  }, [agents]);

  const liveMembers = useMemo(() => (liveState?.members ?? []).filter((m) => m.agentType !== "coordinator"), [liveState]);

  // While the tool INPUT is still streaming, `input.members` is partially-parsed
  // JSON: members arrive one field at a time and dependsOn references point at
  // names not yet present. Building the wave DAG off that flickers and mis-layers
  // dependencies (and briefly collapses to "planning"). Hold the declared-plan
  // fallback until the input finishes parsing (input-available+); the live path
  // below is unaffected (it only runs once the team is seeded).
  const inputStreaming = part.state === "input-streaming";

  // One assignment per member (task + assignee + dependency shape + live status).
  // Prefer live members (real ids for drill-in + real status); fall back to the
  // declared plan (status "spawning") before the team goes live.
  const assignments = useMemo<Assignment[]>(() => {
    if (liveState && liveMembers.length > 0) {
      return liveMembers.map((m) => {
        const task =
          liveState.tasks.find((tt) => tt.assignedTo === m.id && tt.status === "in_progress") ??
          liveState.tasks.find((tt) => tt.assignedTo === m.id);
        return {
          id: m.id,
          name: m.name,
          agentType: m.agentType,
          title: task?.title ?? m.taskTitle,
          dependsOn: m.dependsOn,
          status: deriveMemberDisplay(m, liveState),
        };
      });
    }
    if (inputStreaming) return []; // wait for a complete member list before drawing the DAG
    return (input?.members ?? []).map((m) => ({
      id: m.name,
      name: m.name,
      agentType: m.agentType,
      title: m.title,
      dependsOn: m.dependsOn,
      status: "spawning" as const,
    }));
  }, [liveState, liveMembers, input, inputStreaming]);

  // Topological waves (parallel batches in dependency order) + a stable per-member
  // index (original order) so per-role tint colors don't shuffle on regroup.
  const waves = useMemo(() => computeWaves(assignments), [assignments]);
  const indexById = useMemo(() => new Map(assignments.map((a, i) => [a.id, i])), [assignments]);

  const total = assignments.length;
  const planLine =
    waves.length > 1
      ? t("routingPlanDependent", { count: total, entry: joinNames(waves[0]?.members.map((m) => m.name) ?? []) })
      : t("routingPlanParallel", { count: total });

  const canDrill = Boolean(teamId && liveMembers.length > 0);
  const handleSelect = (id: string) => {
    if (!teamId) return;
    selectMember(teamId, id);
    setActiveToolCallId(toolCallId);
  };

  // Failed call (invalid tool input / denied) — surface a clear error, never the
  // planning heartbeat. Checked before the "nothing declared" fallback because an
  // errored part also has zero assignments and would otherwise look stuck-planning.
  if (part.state === "output-error" || part.state === "output-denied") {
    return <TeamCreateErrorCard part={part} />;
  }

  // Nothing declared yet — Coordinator is still forming the plan.
  if (assignments.length === 0) {
    return (
      <div onClick={(e) => e.stopPropagation()}>
        <div className="surface-elevated text-muted-foreground/70 flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
          <HeartbeatDot className="size-3" />
          {t("coordinatorPlanning")}
        </div>
      </div>
    );
  }

  // Gate label per wave: entry = "starts now"; a dependent wave reads what unlocks
  // it and shifts through queued → ready·running → done as its upstream completes.
  const gateLabel = (wi: number, gate: string[], ws: "done" | "now" | "queued") => {
    if (ws === "done") return t("gateDone");
    if (wi === 0) return t("waveStart");
    return ws === "now" ? t("gateReady", { names: joinNames(gate) }) : t("waveAfter", { names: joinNames(gate) });
  };

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <div className="surface-elevated overflow-hidden rounded-lg px-3 py-3">
        {/* Intent — the coordinator's one-line reading of the request. Everything
            else the header used to restate (subtask count, dependency order, entry
            members, N/M progress) is already carried by the wave DAG below: rows =
            subtasks, waves + spine + gates = dependencies, wave 1 = entry, per-row
            status badges = progress. The prose + aggregate were pure duplication.
            planLine survives only as the headline fallback when intent is absent. */}
        <div className="flex items-start gap-2">
          <Goal className="text-primary mt-0.5 size-4 shrink-0" />
          <div className="text-foreground min-w-0 flex-1 text-sm leading-snug font-medium">
            {intent ?? planLine}
          </div>
        </div>

        {/* Dependency DAG — waves down a spine; each gate names what unlocks it and
            lights up (queued → running → done) as execution advances. No divider
            rule: the card stays one continuous surface, separated only by spacing. */}
        <div className="mt-3">
          {waves.map((wave, wi) => {
            const ws = waveStatusOf(wave.members);
            const isLast = wi === waves.length - 1;
            return (
              <div key={wi} className={cn("relative pl-7", !isLast && "pb-2.5")}>
                {!isLast && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-[22px] bottom-0 left-[9px] w-px",
                      // Softened: a done path is a faint cue, not a heavy dark rule.
                      ws === "done" ? "bg-foreground/15" : "bg-border",
                    )}
                  />
                )}
                {/* Wave marker — deliberately lighter than a member avatar (chrome <
                    content). Only the ACTIVE wave is prominent (primary); done + queued
                    recede so a finished DAG isn't a column of heavy dark dots (the
                    top-heavy look). */}
                <span
                  className={cn(
                    "text-2xs absolute top-0 left-0 grid size-5 place-items-center rounded-full font-mono font-bold",
                    ws === "now"
                      ? "bg-primary text-primary-foreground"
                      : ws === "done"
                        ? "bg-muted text-muted-foreground"
                        : "border-border text-muted-foreground/70 bg-background border",
                  )}
                >
                  {ws === "done" ? <Check className="size-3" /> : wi + 1}
                </span>
                {/* Gate — structural caption, not content. Smaller + lighter than a
                    member name so the member rows read as the protagonists; the active
                    gate picks up the primary hue to tie it to its lit marker. */}
                <div
                  className={cn(
                    "text-2xs flex min-h-5 items-center",
                    ws === "now"
                      ? "text-primary font-medium"
                      : ws === "done"
                        ? "text-muted-foreground/60"
                        : "text-muted-foreground",
                  )}
                >
                  {gateLabel(wi, wave.gate, ws)}
                </div>
                <div className="mt-1.5 space-y-1">
                  {wave.members.map((a) => (
                    <PlanRow
                      key={a.id}
                      a={a}
                      index={indexById.get(a.id) ?? 0}
                      avatar={avatarBySlug.get(a.agentType) ?? null}
                      onSelect={canDrill ? () => handleSelect(a.id) : undefined}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
