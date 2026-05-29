"use client";

import { useEffect, useRef } from "react";
import { Ban, CheckCircle, ChevronDown, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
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
import { seedTeamFromOutput, useTeamHydration } from "@/hooks/use-team-hydration";
import { useTeamActions, useTeamState, type TeamMemberState } from "@/stores/team-store";
import { useToolActions, useToolExpandOverride } from "@/stores/tool-store";

import { HeartbeatDot, MemberCard, MemberStatusIcon, RelativeTime, TeamPanelLayout, type TFn } from "./team-panel";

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

  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");
  const isActive = liveState?.status === "active";
  const isAborted = liveState?.status === "aborted";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderAgent title={teamName} />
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
        ) : liveState ? (
          <span className="flex items-center gap-1.5">
            {isActive ? (
              <HeartbeatDot />
            ) : isAborted ? (
              <Ban className="size-3 text-amber-500" />
            ) : (
              <CheckCircle className="size-3 text-emerald-500" />
            )}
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
  const toolCallId = (part as unknown as { toolCallId?: string }).toolCallId;

  const { selectMember } = useTeamActions();

  // Subscribe to live state — re-renders on any cross-turn write to this team.
  const liveState = useTeamState(teamId);
  const teamName = liveState?.name ?? output?.name ?? input?.name ?? t("defaultTeamName");

  // ── Expand / collapse — T2-style lazy hydration ─────────────────────
  //
  // Auto-policy is deliberately conservative: expanded ONLY while the tool
  // itself is loading (input-streaming / input-available). Once output is
  // available, default collapsed — chat history doesn't auto-open many
  // historical teams just because the user scrolled past them.
  //
  // Transition auto-pin (effect below) preserves the expanded view across
  // the loading→loaded boundary so the spawning UI doesn't suddenly fold
  // away the moment the tool completes in the current session.
  //
  // User toggle (persisted in tool-store via expandOverride) wins.
  const { toggleExpand, setActiveToolCallId } = useToolActions();
  const expandOverride = useToolExpandOverride(toolCallId ?? "");
  const { isPending } = getToolStatus(part.state);
  const autoExpanded = isPending;
  const expanded = expandOverride !== undefined ? expandOverride : autoExpanded;

  // Loading→loaded transition handler — fires once when the tool completes
  // in the current session (input-* → output-available). Does two things
  // atomically in the same effect so there's no gap window where the store
  // is unseeded but the backend is already broadcasting team:state-update
  // events for the freshly-spawned members:
  //
  //   1. Pin expanded=true (preserves the spawning UI across the boundary).
  //   2. Seed the store synchronously via `seedTeamFromOutput`. The hook's
  //      own effect can't substitute here — it fires on the NEXT render
  //      after auto-pin propagates `expanded=true`, leaving one frame
  //      where WS events would no-op against the unseeded store.
  //
  // Chat-history teams (loaded already in output-available, no prior
  // loading observed) don't hit this branch — the useTeamHydration call
  // below handles their seed-on-expand.
  const wasPendingRef = useRef(isPending);
  useEffect(() => {
    const justCompleted = wasPendingRef.current && !isPending;
    wasPendingRef.current = isPending;
    if (!justCompleted) return;

    if (toolCallId && expandOverride === undefined) {
      toggleExpand(toolCallId, true);
    }
    if (output) {
      seedTeamFromOutput({ output, toolCallId });
    }
  }, [isPending, toolCallId, expandOverride, toggleExpand, output]);

  // Lazy seed + snapshot fetch, gated on expand. Chat scrollback past N
  // collapsed teams pays zero HTTP. Idempotent re-seed if the transition
  // effect above already seeded.
  useTeamHydration({ enabled: expanded, output, toolCallId });

  // Drill-down wiring: clicking a member card opens the workspace panel for
  // this team_create tool AND preselects the clicked member, so the panel
  // lands directly on MemberStreamPane (its full stream + delivered results).
  const handleSelectMember = (memberId: string) => {
    if (!teamId || !toolCallId) return;
    selectMember(teamId, memberId);
    setActiveToolCallId(toolCallId);
  };

  // Compute members up-front so the header can show a count regardless of
  // expanded state. Lead is filtered out (bookkeeping row, no UI value).
  const fallbackMembers: TeamMemberState[] = (output?.members ?? []).map((m) => ({
    id: m.id,
    name: m.name,
    agentType: m.agentType,
    status: m.status as TeamMemberState["status"],
  }));
  const members = (liveState?.members ?? fallbackMembers).filter((m) => m.agentType !== "lead");
  const previewMembers = input?.members ?? [];

  return (
    // Outer chrome matches the T2 expanded-card pattern (see message-part.tsx
    // T2 branch): single `bg-sidebar` block, no border, no surface-elevated.
    // Header and body share the same background; MemberCards inside use
    // their own bg-card to stand out as nested tiles on the sidebar tone.
    // No hover tint on the header — bg-sidebar is already a muted soft
    // surface, stacking another layer fights the reading rhythm; chevron
    // rotation + cursor-pointer carry the affordance (same as T2).
    <div className="bg-sidebar w-full overflow-hidden rounded-lg">
      <button
        type="button"
        // stopPropagation — team_create is configured `expand: "panel"`, so
        // message-part.tsx wraps the whole inline component in a clickable
        // div that opens the workspace panel on click. Without stopping the
        // header's click here, expand/collapse would ALSO pop the workspace
        // open. Workspace should only open when a member card is clicked.
        onClick={(e) => {
          e.stopPropagation();
          if (toolCallId) toggleExpand(toolCallId);
        }}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-xs"
      >
        <Users className="text-muted-foreground size-3.5 shrink-0" />
        <span className="text-foreground truncate font-medium">{teamName}</span>
        {/* Status pill removed — active/done is already conveyed by:
            (a) auto-expand-collapse policy (active expanded, done collapsed),
            (b) RelativeTime freshness (active = fresh, done = stale),
            (c) member pulse + status pill visible when expanded. */}
        {isSpawning && <Shimmer className="text-2xs">{t("spawningMembers", { count: previewMembers.length })}</Shimmer>}
        {liveState && (
          <span className="text-muted-foreground/70 text-2xs ml-auto">
            <RelativeTime at={liveState.lastActivityAt} />
          </span>
        )}
        <ChevronDown
          className={cn(
            "text-muted-foreground/60 size-3.5 shrink-0 transition-transform",
            expanded ? "" : "-rotate-90",
            !liveState && !isSpawning && "ml-auto",
          )}
          aria-hidden
        />
      </button>

      {/* Body — only mounted when expanded, so per-member computation +
          subscriptions don't run while collapsed. Spawning vs live render
          different placeholders, but the outer chrome stays identical so
          there's no visual jump when the spawn settles. */}
      {expanded && isSpawning && (
        <div className="space-y-0.5 px-3 py-2">
          {previewMembers.map((m, i) => (
            <div
              key={i}
              className="text-2xs flex animate-pulse items-center gap-2"
              style={{ animationDelay: `${i * 200}ms` }}
            >
              <span className="bg-muted-foreground/40 size-1.5 shrink-0 rounded-full" />
              <span className="text-foreground truncate font-medium">{m.name}</span>
              <span className="text-muted-foreground/70 text-2xs truncate font-mono">{m.agentType}</span>
            </div>
          ))}
        </div>
      )}
      {expanded && !isSpawning && liveState && members.length > 0 && (
        <div className="space-y-2 px-3 py-2">
          {members.map((m) => (
            <MemberCard key={m.id} member={m} team={liveState} onSelect={() => handleSelectMember(m.id)} t={t as TFn} />
          ))}
        </div>
      )}
    </div>
  );
}
