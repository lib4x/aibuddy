"use client";

import { Archive, ArchiveRestore } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolInlineComponentProps } from "@zapvol/common";

import { ToolActivityCard, ToolActivityChip } from "@/components/ai-elements/tool-activity-card";

/**
 * Memory tool views — Tier 2 (activity card).
 *
 * Both `save_memory` and `recall_memory` carry meaningful payload (what was
 * saved / what was found), so they earn the card form rather than a single
 * compact row.
 */

interface SaveMemoryInput {
  filename?: string;
  name?: string;
  description?: string;
  type?: "user" | "feedback" | "project" | "reference";
}

interface SaveMemoryOutput {
  saved?: boolean;
  filename?: string;
}

// ── save_memory ──

export function SaveMemoryInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const input = part.input as SaveMemoryInput | undefined;
  const output = part.output as SaveMemoryOutput | undefined;

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.memory.error", { defaultValue: "Failed" })
    : isLoading
      ? t("tools.memory.saving", { defaultValue: "Saving…" })
      : output?.filename
        ? t("tools.memory.savedAs", { defaultValue: "Saved as {{filename}}", filename: output.filename })
        : t("tools.memory.saved", { defaultValue: "Saved" });

  return (
    <ToolActivityCard
      part={part}
      icon={<Archive className="size-3.5" />}
      tone="success"
      actionLabel={t("tools.memory.saveAction", { defaultValue: "Save memory" })}
      primary={input?.name}
      secondary={secondary}
      pills={
        !isLoading && !isError && input?.type
          ? [
              <ToolActivityChip
                key="type"
                label={t("tools.memory.typeLabel", { defaultValue: "type" })}
                value={t(`tools.memory.type.${input.type}`, { defaultValue: input.type })}
              />,
            ]
          : undefined
      }
    />
  );
}

// ── recall_memory ──

interface RecallMemoryInput {
  query?: string;
}

interface RecalledMemory {
  filename?: string;
  description?: string;
}

interface RecallMemoryOutput {
  memories?: RecalledMemory[];
}

export function RecallMemoryInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const input = part.input as RecallMemoryInput | undefined;
  const output = part.output as RecallMemoryOutput | undefined;

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";
  const memories = output?.memories ?? [];

  const secondary = isError
    ? t("tools.memory.error", { defaultValue: "Failed" })
    : isLoading
      ? t("tools.memory.searching", { defaultValue: "Searching…" })
      : t("tools.memory.foundCount", {
          count: memories.length,
          defaultValue: "{{count}} memories found",
        });

  return (
    <ToolActivityCard
      part={part}
      icon={<ArchiveRestore className="size-3.5" />}
      tone="primary"
      actionLabel={t("tools.memory.recallAction", { defaultValue: "Recall memory" })}
      primary={input?.query ? `“${input.query}”` : undefined}
      secondary={secondary}
      pills={
        !isLoading && !isError && memories.length > 0
          ? memories.slice(0, 3).map((m, i) => (
              <ToolActivityChip key={m.filename ?? i} label={m.description ?? m.filename ?? "—"} />
            ))
          : undefined
      }
    />
  );
}
