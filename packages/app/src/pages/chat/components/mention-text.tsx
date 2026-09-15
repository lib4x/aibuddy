import { Fragment, useMemo } from "react";

import { cn } from "@/lib/utils";
import { useAllTeams, useTeamActions } from "@/stores/team-store";
import { useToolActions } from "@/stores/tool-store";
import { memberTint } from "@/tools/member-identity";

import { useChatContext } from "../chat-context";

// What a resolved `@name` points at. `drill` is set only for team members —
// clicking opens that member's execution stream in the workspace panel. `tintIdx`
// is the member's roster index, so the chip carries the SAME hue the roster /
// plan rows give that member (identity is consistent across surfaces). Channel
// agents and the Coordinator resolve without a tint (accent chip, no drill).
interface MentionHit {
  label: string;
  drill?: { teamId: string; memberId: string; spawnToolCallId?: string };
  tintIdx?: number;
}

interface Segment {
  type: "text" | "mention";
  text: string;
  hit?: MentionHit;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Match `@<name>` against the KNOWN candidate set rather than a generic charset.
// This is why non-ASCII names (`@知微`) work and why false positives are rare —
// only real member / agent names ever form a chip. Longest-first alternation
// resolves overlaps (a slug that is a prefix of another name); the trailing
// boundary stops ASCII partial matches (`@research` inside `@researcher`).
function splitMentions(text: string, candidates: Map<string, MentionHit>): Segment[] {
  if (candidates.size === 0 || !text.includes("@")) return [{ type: "text", text }];
  const keys = [...candidates.keys()]
    .filter((k) => k.length > 0)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  if (keys.length === 0) return [{ type: "text", text }];
  const re = new RegExp(`@(${keys.join("|")})(?![\\w-])`, "g");

  const segments: Segment[] = [];
  let cursor = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > cursor) segments.push({ type: "text", text: text.slice(cursor, at) });
    segments.push({ type: "mention", text: m[0], hit: candidates.get(m[1]) });
    cursor = at + m[0].length;
  }
  if (cursor < text.length) segments.push({ type: "text", text: text.slice(cursor) });
  return segments;
}

/**
 * Renders agent text with `@name` mentions as identity chips. Resolves against
 * the live team roster (all teams, any status — a finished team's members are
 * still valid mention targets) plus the channel's agent members. Team-member
 * mentions are tinted to match the roster and drill into that member's stream on
 * click; channel-agent / Coordinator mentions render as a plain accent chip.
 * Unknown `@tokens` stay plain text so stale mentions degrade gracefully.
 */
export function MentionText({ text, className }: { text: string; className?: string }) {
  const { agentMembers } = useChatContext();
  const teams = useAllTeams();
  const { selectMember } = useTeamActions();
  const { setActiveToolCallId } = useToolActions();

  const candidates = useMemo(() => {
    const map = new Map<string, MentionHit>();
    // Channel agents first (by name AND slug) — lowest priority, may be
    // overridden by a team member sharing the same name below.
    for (const a of agentMembers) {
      const hit: MentionHit = { label: a.name ?? a.slug ?? "agent" };
      if (a.name) map.set(a.name, hit);
      if (a.slug) map.set(a.slug, hit);
    }
    // Team members (by name) — the primary mention target in the team model,
    // where the Coordinator and peers address each other by name.
    for (const team of teams) {
      const roster = team.members.filter((m) => m.agentType !== "coordinator");
      roster.forEach((m, i) => {
        if (!m.name) return;
        map.set(m.name, {
          label: m.name,
          drill: { teamId: team.teamId, memberId: m.id, spawnToolCallId: team.spawnToolCallId },
          tintIdx: i,
        });
      });
      const coordinator = team.members.find((m) => m.agentType === "coordinator");
      if (coordinator?.name) map.set(coordinator.name, { label: coordinator.name });
    }
    return map;
  }, [agentMembers, teams]);

  const segments = useMemo(() => splitMentions(text, candidates), [text, candidates]);

  return (
    <span className={cn("text-sm leading-relaxed whitespace-pre-wrap", className)}>
      {segments.map((seg, i) => {
        if (seg.type === "text" || !seg.hit) return <Fragment key={i}>{seg.text}</Fragment>;
        const hit = seg.hit;
        const tint = hit.tintIdx != null ? memberTint(hit.tintIdx) : null;
        // Channel agent / Coordinator: a simple blue reference, consistent with
        // the composer's @mention (plain `text-info`, no box). Only team members
        // get the identity-tinted, clickable chip below.
        if (!hit.drill) {
          return (
            <span key={i} className="text-info align-baseline font-medium" title={hit.label}>
              @{hit.label}
            </span>
          );
        }
        const drill = hit.drill;
        const chipCls = cn(
          "cursor-pointer rounded border-0 px-1 py-0.5 align-baseline font-medium transition-[filter] hover:brightness-95",
          tint ? cn(tint.bg, tint.icon) : "bg-info/10 text-info",
        );
        return (
          <button
            key={i}
            type="button"
            title={`查看 ${hit.label} 的执行`}
            onClick={() => {
              selectMember(drill.teamId, drill.memberId);
              if (drill.spawnToolCallId) setActiveToolCallId(drill.spawnToolCallId);
            }}
            className={chipCls}
          >
            @{hit.label}
          </button>
        );
      })}
    </span>
  );
}

/** Cheap gate for the message renderer — real resolution happens in MentionText. */
export function hasMention(text: string): boolean {
  return text.includes("@");
}
