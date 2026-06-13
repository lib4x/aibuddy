"use client";

import type React from "react";
import { ClipboardPlus, MessageSquare, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type { TeamReplanInput, TeamReplanOutput, TeamSendMessageInput } from "@zapvol/common/tools/team.tool";

import { truncate } from "@/lib/utils";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

// ── team_send_message ──

export function TeamMessageInline({ part }: ToolInlineComponentProps) {
  const input = part.input as TeamSendMessageInput | undefined;
  const to = input?.to ?? "member";
  const content = input?.content ?? "";
  const target = to === "broadcast" ? "all" : to.slice(0, 8);

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<MessageSquare className="size-3.5" />}
      iconColor="text-blue-500"
      primary={
        <>
          <span className="font-mono">{target}</span>
          <span className="ml-1.5">“{truncate(content, 60)}”</span>
        </>
      }
    />
  );
}

// ── team_dissolve ──
// Dissolve handling in the team store now fires from WS team:state-update events
// rather than tool-card side-effects.

export function TeamDissolveInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<Square className="size-3.5" />}
      primary={part.state === "output-available" ? t("teamDissolvedDone") : t("teamDissolved")}
    />
  );
}

// ── team_replan ──
//
// Lead's atomic "cancel some, add some" failure-recovery action. Renders a
// single-line summary of the operation in three states:
//   in-flight     → "Replanning…" (icon-only intent)
//   completed     → "Cancelled A, B · Added C" (concrete counts + first names)
//   nothing to do → "Replan: no-op" (defensive — coordinator rejects empty input
//                    so this shouldn't fire, but the render path stays safe)
//
// We deliberately don't show the prompts / dependsOn of added members here —
// inline is the compact surface (tier T1). The full cancel/add plan lives in
// the parent team_create card's state which re-renders from WS events.

function joinNames(names: string[] | undefined, max = 2): string | null {
  if (!names || names.length === 0) return null;
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

export function TeamReplanInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as TeamReplanInput | undefined;
  const output = part.state === "output-available" ? (part.output as TeamReplanOutput | undefined) : undefined;

  // Prefer the output names (authoritative — coordinator may have normalized
  // them) over input names while still streaming.
  const cancelled = joinNames(output?.cancelled ?? input?.cancel);
  const added = joinNames(output?.added ?? input?.add?.map((m) => m.name));

  let primary: React.ReactNode;
  if (part.state !== "output-available") {
    primary = t("teamReplanning", { defaultValue: "Replanning…" });
  } else if (!cancelled && !added) {
    primary = t("teamReplanNoop", { defaultValue: "Replan: no changes" });
  } else {
    const segments: string[] = [];
    if (cancelled) {
      segments.push(t("teamReplanCancelled", { names: cancelled, defaultValue: "Cancelled {{names}}" }));
    }
    if (added) {
      segments.push(t("teamReplanAdded", { names: added, defaultValue: "Added {{names}}" }));
    }
    primary = segments.join(" · ");
  }

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<ClipboardPlus className="size-3.5" />}
      iconColor="text-amber-500"
      primary={primary}
    />
  );
}
