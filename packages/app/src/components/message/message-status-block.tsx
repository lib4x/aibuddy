import { BanIcon, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export interface MessageStatusBlockProps {
  variant: "error" | "cancelled";
  /**
   * Optional detail text. For "error" variant this is the concrete failure
   * (e.g. `metadata.error` run through `formatError`). When present it IS the
   * line — the generic headline is only a fallback for surfaces that carry no
   * detail (chat rows). Long details truncate to one line; full text on hover.
   */
  detail?: string;
  /**
   * Override the default i18n headline. Pass `""` to suppress the headline
   * entirely — falls back to `detail` (or renders icon-only if neither given).
   */
  label?: string;
}

/**
 * Terminal-state signal for an assistant message — a single narrative line, not
 * a card. Errors / cancellations are a *status* the agent ended in, not a
 * reviewable artifact, so they read in the same borderless 旁白 register as
 * reasoning and T1 tool rows (no border / bg / rounded box): a tinted icon +
 * one line of text, left-aligned with the surrounding content.
 *
 * `error` — destructive tint + XCircle (same error icon as ToolCompactRow, so
 *           failure iconography is consistent across the whole stream).
 * `cancelled` — muted tint + BanIcon.
 */
export function MessageStatusBlock({ variant, detail, label: labelOverride }: MessageStatusBlockProps) {
  const { t } = useTranslation("chat");
  const isError = variant === "error";
  const Icon = isError ? XCircle : BanIcon;
  const headline =
    labelOverride !== undefined
      ? labelOverride
      : isError
        ? t("status.error", { defaultValue: "Agent response failed." })
        : t("status.cancelled", { defaultValue: "Cancelled." });

  // Prefer the concrete detail (the real error); fall back to the generic
  // headline when a surface has nothing more specific to say. Either way it's
  // one line — the icon already conveys "failed" / "cancelled".
  const text = detail && detail.length > 0 ? detail : headline;

  return (
    // Terminal end-state, not another narration step. A full-width top hairline
    // (horizontal axis) demarcates "the run ended here" — orthogonal to the
    // write_todos stage chain's *vertical* dashed rule, so it never reads as a
    // continuation of that chain. Below it, a flush icon + text line shares the
    // borderless narration geometry (text-sm + size-3.5 icon aligned like the
    // tool rows); state is carried by destructive color + font-medium weight.
    <div className="border-border mt-2 border-t pt-2">
      <div className={cn("flex items-center gap-2 text-sm", isError ? "text-destructive" : "text-muted-foreground")}>
        <Icon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate font-medium" title={text || undefined}>
          {text}
        </span>
      </div>
    </div>
  );
}
