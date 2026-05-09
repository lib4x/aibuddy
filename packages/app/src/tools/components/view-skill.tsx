"use client";

import { BookOpen, BookOpenCheck } from "lucide-react";

import type { ToolInlineComponentProps } from "@zapvol/common";

import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";

/**
 * `view_skill` — Tier 1 (compact row).
 *
 * Read-only zero-payload: agent loads a skill's body. The user only needs
 * "loaded X" / "loading X". State is conveyed via icon (CompactRow swaps to
 * Loader2 / XCircle automatically).
 */
export function ViewSkillInlineComponent({ part }: ToolInlineComponentProps) {
  const input = part.input as { skill_name?: string; path?: string } | undefined;
  const skillName = input?.skill_name ?? "skill";
  const filePath = input?.path;
  const label = filePath && filePath !== "SKILL.md" ? `${skillName}/${filePath}` : skillName;

  const isDone = part.state === "output-available";

  return (
    <ToolCompactRow
      part={part}
      icon={isDone ? <BookOpenCheck className="size-3.5" /> : <BookOpen className="size-3.5" />}
      iconColor="text-primary"
      primary={isDone ? `已加载 ${label}` : `加载 ${label}`}
    />
  );
}
