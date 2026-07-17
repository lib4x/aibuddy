"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, CheckCircle, ChevronDown, ChevronRight, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { TeamCreateInput, TeamCreateOutput } from "@zapvol/common/tools/team.tool";

import { cn, getToolStatus } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  ToolBarHeader,
  ToolContent,
  ToolHeaderAgent,
  ToolRoot,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { useReleaseAutoScroll } from "@/components/message/auto-scroll-control";
import { useAgentList } from "@/hooks/queries/use-agent";
import { seedTeamFromOutput, useTeamHydration } from "@/hooks/use-team-hydration";
import { useSelectedMember, useTeamActions, useTeamState } from "@/stores/team-store";
import type { TeamMemberState, TeamState } from "@/stores/team-store";
import { useToolActions } from "@/stores/tool-store";

import {
  deriveMemberDisplay,
  HeartbeatDot,
  MemberCard,
  MemberFooterStats,
  MemberHeaderContent,
  MemberRosterRow,
  MemberStatusIcon,
  pickPanelMember,
  RelativeTime,
  TeamPanelLayout,
  WaveList,
} from "./team-panel";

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
  useTeamHydration({ enabled: !!output, output, toolCallId });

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
          // left rail (Lead + roster + ledger) + right detail pane that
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
// Inline Component — state-aware team card in the chat stream
// ════════════════════════════════════════════════════════════════════
// team_create is the heaviest thing the agent does (spins up N parallel members
// = a temporary org), so it's a first-class T3 capability card, not a one-line
// tool row. It renders as a surface-elevated card with the roster EXPANDED by
// default (the roster is the point); the header toggles collapse but the card
// keeps its chrome in both states. Slim header (~h-9): name · progress +
// working/blocked/failed + freshness. The body groups members into dependency
// waves (WaveList) so the execution shape reads at a glance; blocked members
// name the upstream they wait on.
//
// Two-level detail unchanged: the roster is the member switcher; clicking a
// member row opens that member's full stream in the workspace panel (a whole
// transcript is too heavy for inline). team_create stays `expand: "panel"` so
// it's panel-eligible; the root stopPropagation neutralizes message-part's
// whole-component panel-open wrapper so the HEADER click toggles the card.

// Count members by display status (blocked-aware) for the header summary.
function memberCounts(members: TeamMemberState[], team: TeamState) {
  const c = { spawning: 0, idle: 0, working: 0, done: 0, failed: 0, blocked: 0 };
  for (const m of members) c[deriveMemberDisplay(m, team)]++;
  return c;
}

// Header meta — the muted progress "· 3/6 done" (active) or "· N members"
// (spawning / terminal), sitting right after the team name.
function TeamHeadMeta({
  isPending,
  pendingCount,
  members,
  team,
}: {
  isPending: boolean;
  pendingCount: number;
  members: TeamMemberState[];
  team: TeamState | undefined;
}) {
  const { t } = useTranslation("team");
  if (isPending) {
    return (
      <span className="text-muted-foreground/70 shrink-0 text-xs">· {t("memberCount", { count: pendingCount })}</span>
    );
  }
  if (!team || members.length === 0) return null;
  if (team.status !== "active") {
    return (
      <span className="text-muted-foreground/70 shrink-0 text-xs">· {t("memberCount", { count: members.length })}</span>
    );
  }
  const done = members.filter((m) => deriveMemberDisplay(m, team) === "done").length;
  return (
    <span className="text-muted-foreground/70 shrink-0 text-xs tabular-nums">
      · {t("progressDone", { done, total: members.length })}
    </span>
  );
}

// Header stats cluster (right side) — liveness + attention. Active: working
// heartbeat + blocked/failed counts + freshness. Terminal: completed/aborted +
// freshness. Spawning: heartbeat + label. Zero counts are omitted.
function TeamHeadStats({
  isPending,
  members,
  team,
}: {
  isPending: boolean;
  members: TeamMemberState[];
  team: TeamState | undefined;
}) {
  const { t } = useTranslation("team");
  if (isPending) {
    return (
      <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
        <HeartbeatDot className="size-3" />
        {t("spawning")}
      </span>
    );
  }
  if (!team) return null;
  if (team.status !== "active") {
    const aborted = team.status === "aborted";
    return (
      <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
        {aborted ? <Ban className="size-3" /> : <CheckCircle className="size-3" />}
        {t(aborted ? "statusAborted" : "statusCompleted")}
        <span className="text-muted-foreground/40">·</span>
        <RelativeTime at={team.createdAt} />
      </span>
    );
  }
  const c = memberCounts(members, team);
  const segs: ReactNode[] = [];
  if (c.working > 0)
    segs.push(
      <span key="w" className="text-foreground/80 inline-flex items-center gap-1">
        <HeartbeatDot className="size-3" />
        {c.working} {t("memberStatus.working")}
      </span>,
    );
  if (c.blocked > 0)
    segs.push(
      <span key="b" className="text-warning">
        {c.blocked} {t("memberStatus.blocked")}
      </span>,
    );
  if (c.failed > 0)
    segs.push(
      <span key="f" className="text-destructive">
        {c.failed} {t("memberStatus.failed")}
      </span>,
    );
  return (
    <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
      {segs.map((s, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-muted-foreground/30">·</span>}
          {s}
        </Fragment>
      ))}
      {segs.length > 0 && <span className="text-muted-foreground/30">·</span>}
      <RelativeTime at={team.createdAt} />
    </span>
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
  const releaseAutoScroll = useReleaseAutoScroll();

  // Subscribe to live state — re-renders on any cross-turn write to this team.
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");

  // Seed the store ONCE when the tool completes in-session so later WS
  // team:state-update events have a target and the card goes live even if the
  // user never interacts.
  const wasPendingRef = useRef(isPending);
  useEffect(() => {
    const justCompleted = wasPendingRef.current && !isPending;
    wasPendingRef.current = isPending;
    if (justCompleted && output) seedTeamFromOutput({ output, toolCallId });
  }, [isPending, output, toolCallId]);

  // Expanded by default — the roster IS the point of the card. A user toggle
  // (openOverride) pins collapse/expand thereafter.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const open = openOverride ?? true;

  // Hydrate the snapshot whenever the body is open (default) so the roster fills
  // in; a user-collapsed team stops hydrating.
  useTeamHydration({ enabled: open, output, toolCallId });

  // Member-row click → open the workspace panel on that member's full stream.
  const handleSelectMember = (memberId: string) => {
    if (!teamId) return;
    selectMember(teamId, memberId);
    setActiveToolCallId(toolCallId);
  };

  // Resolve each member's leading glyph to its agent's real avatar. agentType IS
  // the agent slug (SubagentDefinition.type), looked up in the cached app-wide
  // agents list (one shared fetch regardless of card count). No avatar → tinted
  // role icon fallback inside MemberCard.
  const { data: agents } = useAgentList();
  const avatarBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents ?? []) if (a.avatar) map.set(a.slug, a.avatar);
    return map;
  }, [agents]);

  const liveMembers = useMemo(() => (liveState?.members ?? []).filter((m) => m.agentType !== "lead"), [liveState]);

  // Planning-phase pseudo-members (before live state) — carry the declared DAG so
  // the roster's wave structure shows immediately from team_create input.
  const plannedMembers = useMemo(
    () =>
      (input?.members ?? []).map((m) => ({
        id: m.name,
        name: m.name,
        agentType: m.agentType,
        dependsOn: m.dependsOn,
        title: m.title,
      })),
    [input],
  );

  return (
    <div onClick={(e) => e.stopPropagation()}>
      {/* Always a surface-elevated card (border/shadow per skin) — the chrome
          stays whether expanded or collapsed. The header carries a bottom divider
          only while the roster body is showing. */}
      <div className="surface-elevated overflow-hidden rounded-lg">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            const next = !open;
            // Expanding settled content = reading scrollback: drop the chat's
            // stick-to-bottom lock so the height jump doesn't yank to the end.
            if (next && !isPending) releaseAutoScroll();
            setOpenOverride(next);
          }}
          className={cn(
            // Neutral header band (bg-sidebar) — matches ToolActivityCard's T2/T3 header
            // convention so the team card reads as one of the stream's tool cards, not a
            // bare outlier. Hover deepens one step (bg-accent), like clickable member rows.
            "group/teamhead bg-sidebar hover:bg-accent flex min-h-9 w-full cursor-pointer items-center gap-2 px-3 text-left transition-colors",
            open && "border-border/40 border-b",
          )}
        >
          <Users className="text-foreground size-3.5 shrink-0" />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="text-foreground truncate text-sm font-medium">{teamName}</span>
            <TeamHeadMeta
              isPending={isPending}
              pendingCount={input?.members?.length ?? 0}
              members={liveMembers}
              team={liveState}
            />
          </span>
          <TeamHeadStats isPending={isPending} members={liveMembers} team={liveState} />
          {open ? (
            <ChevronDown className="text-muted-foreground/40 size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="text-muted-foreground/40 size-3.5 shrink-0" />
          )}
        </button>

        {open && (
          <div className="p-1">
            {isPending ? (
              // Planning view — cards lean on the declared plan (role · agentType ·
              // task), grouped into the declared dependency waves. Non-interactive.
              <WaveList
                members={plannedMembers}
                renderMember={(m, i) => (
                  <MemberCard
                    key={m.id}
                    index={i}
                    name={m.name}
                    agentType={m.agentType}
                    avatar={avatarBySlug.get(m.agentType) ?? null}
                    taskTitle={m.title}
                    status="spawning"
                  />
                )}
              />
            ) : liveState && liveMembers.length > 0 ? (
              // Live roster grouped into dependency waves — the execution shape.
              <WaveList
                members={liveMembers}
                renderMember={(m, i) => (
                  <MemberRosterRow
                    key={m.id}
                    member={m}
                    team={liveState}
                    index={i}
                    avatar={avatarBySlug.get(m.agentType) ?? null}
                    onSelect={() => handleSelectMember(m.id)}
                  />
                )}
              />
            ) : (
              <div className="text-muted-foreground/60 px-2 py-3 text-center text-xs">{t("leadPlanning")}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
