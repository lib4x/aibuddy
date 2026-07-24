"use client";

import type React from "react";
import { AtSign, ClipboardPlus, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type {
  TeamReplanInput,
  TeamReplanOutput,
  TeamSendMessageInput,
  TeamSendMessageOutput,
} from "@zapvol/common/tools/team.tool";

import { cn, truncate } from "@/lib/utils";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

// ── team_send_message ──

// Agent→agent handoff. Reads as a natural "@recipient …" mention (the engine
// already wakes the recipient with this content — see team-wake-bridge), so the
// row is the conversational surface of the handoff, not a generic tool call.
export function TeamMessageInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("team");
  const input = part.input as TeamSendMessageInput | undefined;
  const output = part.state === "output-available" ? (part.output as TeamSendMessageOutput | undefined) : undefined;
  const to = input?.to ?? "member";
  const content = input?.content ?? "";
  const mention = to === "broadcast" ? "@all" : `@${to}`;

  // Lane color = collaboration direction. member→member is horizontal peer
  // collaboration (teal lane, "未经协调员"); anything touching the coordinator is
  // vertical (primary). Roles arrive with the tool output — while still sending,
  // fall back to the vertical/primary treatment.
  const isPeer = output?.fromRole === "member" && output?.toRole === "member";
  const accent = isPeer ? "text-teal-600 dark:text-teal-400" : "text-primary";

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<AtSign className="size-3.5" />}
      iconColor={isPeer ? "text-teal-600 dark:text-teal-400" : undefined}
      primary={
        <>
          <span className={cn(accent, "font-medium")}>{mention}</span>
          {content && <span className="text-muted-foreground ml-1.5">{truncate(content, 80)}</span>}
          {isPeer && (
            <span className="ml-1.5 text-teal-600/70 dark:text-teal-400/70">· {t("peerDirect")}</span>
          )}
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
// Coordinator's atomic "cancel some, add some" failure-recovery action. Renders a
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
