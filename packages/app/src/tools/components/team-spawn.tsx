"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, CheckCircle, Users } from "lucide-react";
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
import { useAgentList } from "@/hooks/queries/use-agent";
import { seedTeamFromOutput, useTeamHydration } from "@/hooks/use-team-hydration";
import { useSelectedMember, useTeamActions, useTeamState } from "@/stores/team-store";
import { useToolActions } from "@/stores/tool-store";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

import {
  HeartbeatDot,
  MemberCard,
  MemberFooterStats,
  MemberHeaderContent,
  MemberRosterRow,
  MemberStatusIcon,
  pickPanelMember,
  RelativeTime,
  TeamPanelLayout,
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
// Inline Component — chat-stream collapsible, EXACTLY like search
// ════════════════════════════════════════════════════════════════════
// Reuses `CollapsibleToolLine` (the shared collapsible-narrative primitive):
//   collapsed → ONE borderless line "Team X · N members · 2/6 tasks · 8s ago"
//   click     → roster (MemberRosterRow list) expands INLINE in the stream,
//               same as search results expanding inline.
//
// Two-level detail:
//   • roster level  — inline (here), the search-parity behavior.
//   • member level  — clicking a row opens the workspace panel on that
//     member's full stream (a whole agent transcript is too heavy for the
//     stream). team_create stays `expand: "panel"` SOLELY so it's panel-
//     eligible (useToolPanelEntries) and `setActiveToolCallId` can target it.
//     The root stopPropagation neutralizes message-part's whole-component
//     click→panel wrapper so the LINE click toggles inline (not panel); the
//     panel opens only via an explicit member-row click.
//
// Subscribes to teamStore so in-session wake-driven writes refresh the line
// in place; lazily fetches the snapshot on FIRST expand (historical teams).

export function TeamCreateInline({ part }: ToolComponentProps<TeamCreateOutput>) {
  const { t } = useTranslation("team");
  const input = part.input as TeamCreateInput | undefined;
  const output = part.output;
  const teamId = output?.teamId;
  const toolCallId = part.toolCallId;
  const { isPending } = getToolStatus(part.state);

  const { selectMember } = useTeamActions();
  const { setActiveToolCallId } = useToolActions();

  // Subscribe to live state — re-renders on any cross-turn write to this team.
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");

  // Seed the store ONCE when the tool completes in-session so later WS
  // team:state-update events have a target and the line goes live even if the
  // user never expands.
  const wasPendingRef = useRef(isPending);
  useEffect(() => {
    const justCompleted = wasPendingRef.current && !isPending;
    wasPendingRef.current = isPending;
    if (justCompleted && output) seedTeamFromOutput({ output, toolCallId });
  }, [isPending, output, toolCallId]);

  // Lazy snapshot fetch — only after the user first expands (historical teams
  // that were never seeded in-session). Scrollback past N collapsed teams pays
  // zero HTTP.
  const [hasExpanded, setHasExpanded] = useState(false);
  useTeamHydration({ enabled: hasExpanded, output, toolCallId });

  // Member-row click → open the workspace panel on that member's full stream.
  const handleSelectMember = (memberId: string) => {
    if (!teamId) return;
    selectMember(teamId, memberId);
    setActiveToolCallId(toolCallId);
  };

  // Collapsed meta is intentionally STABLE — only the member count, which comes
  // from `output` and never depends on store hydration. Task progress + freshness
  // used to live here too, but they only exist once liveState is hydrated (on
  // expand / panel-open), so they appeared abruptly after interaction. They now
  // live in the expanded body (TeamSummaryHeader), shown only on a deliberate
  // expand.
  const members = (liveState?.members ?? output?.members ?? []).filter((m) => m.agentType !== "lead");

  // Both pending and settled return a plain string so the row renders the team
  // name in the shared T1 narrative typography (text-sm · muted-foreground →
  // hover foreground), identical to every other tool row. Pending additionally
  // shimmers (ToolCompactRow shimmers string primaries while in-flight).
  const primary = isPending
    ? (input?.members?.length ?? 0) > 0
      ? t("spawningMembers", { count: input?.members?.length ?? 0 })
      : t("spawning")
    : teamName;

  const secondary = isPending ? undefined : t("memberCount", { count: members.length });

  // Live members (need a TeamState for tasks/parts → only when hydrated).
  const liveMembers = (liveState?.members ?? []).filter((m) => m.agentType !== "lead");

  // Resolve each member's leading glyph to its agent's real avatar. agentType
  // IS the agent slug (SubagentDefinition.type), so look it up in the cached,
  // app-wide agents list (shared React Query — one fetch regardless of how many
  // team cards are on screen). Members whose agentType has no avatar (built-in
  // subagents, or agents without an uploaded image) fall back to the tinted
  // role icon inside MemberCard.
  const { data: agents } = useAgentList();
  const avatarBySlug = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents ?? []) if (a.avatar) map.set(a.slug, a.avatar);
    return map;
  }, [agents]);

  return (
    <div onClick={(e) => e.stopPropagation()}>
      <CollapsibleToolLine
        part={part}
        icon={<Users className="size-3.5" />}
        primary={primary}
        secondary={secondary}
        // member 数量通常很少,不套 max-h-64 截断滚动,roster 一次全看到。
        // body 是下方 bg-accent/20 的成组面板(有 chrome),保留默认 mt-1.5 的 6px
        // 间隔跟折叠行隔开。
        scrollBody={false}
        onOpenChange={(open) => {
          if (open) setHasExpanded(true);
        }}
      >
        {/* roster 成组卡片:跟 read_file/write_file 的 OutputCell 同一套 chrome
            (bg-background + border + rounded-md)—— 靠边框区分,所有可展开工具 body
            一致。p-1 给圆角行 pill 在卡片内留一圈边;hover 的 bg-accent/40 在
            bg-background 上对比清晰。 */}
        <div className="border-border bg-background rounded-md border p-1">
          {isPending ? (
            // Spawning roster — the planning view. No runtime data yet, so the
            // cards lean on the declared plan: role icon + agentType chip + task
            // title + "waits on X" relation. Non-interactive (no stream yet).
            <div className="space-y-1">
              {(input?.members ?? []).map((m, i) => (
                <MemberCard
                  key={i}
                  index={i}
                  name={m.name}
                  agentType={m.agentType}
                  avatar={avatarBySlug.get(m.agentType) ?? null}
                  taskTitle={m.title}
                  dependsOn={m.dependsOn}
                  status="spawning"
                />
              ))}
            </div>
          ) : liveState && liveMembers.length > 0 ? (
            // Roster only — no aggregate strip. With ≤8 fully-visible cards (each
            // showing role icon + name·task·deps + status + steps·tools·tokens),
            // the rows ARE the overview; a re-aggregated counts band is redundant.
            <div className="space-y-1">
              {liveMembers.map((m, i) => (
                <MemberRosterRow
                  key={m.id}
                  member={m}
                  team={liveState}
                  index={i}
                  avatar={avatarBySlug.get(m.agentType) ?? null}
                  onSelect={() => handleSelectMember(m.id)}
                />
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground/60 px-2 py-3 text-center text-xs">{t("leadPlanning")}</div>
          )}
        </div>
      </CollapsibleToolLine>
    </div>
  );
}
