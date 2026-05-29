import { AlertCircle, BanIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export interface MessageStatusBlockProps {
  variant: "error" | "cancelled";
  /**
   * Optional detail text. For "error" variant, rendered as mono code below the
   * label — used by AgentMessage to surface `metadata.error` formatted output.
   * MessageRow leaves this undefined since chat-side errors are already conveyed
   * by `message.status === "error"` (no actionable detail in the row context).
   */
  detail?: string;
  /**
   * Override the default i18n headline. Pass `""` to suppress the headline
   * entirely (icon + detail only) — used in tool-card error fallback where
   * the card's actionLabel already gives the context and a message-level
   * "Agent response failed." headline would read awkwardly.
   */
  label?: string;
}

/**
 * Shared status block for terminal-state assistant messages.
 *
 * `error` — destructive tint + AlertCircle. Used by both task (metadata.error)
 *           and chat (status === "error").
 * `cancelled` — muted tint + BanIcon. Chat-side only today; task doesn't have
 *               a "cancelled" message state yet.
 */
export function MessageStatusBlock({ variant, detail, label: labelOverride }: MessageStatusBlockProps) {
  const { t } = useTranslation("chat");
  const Icon = variant === "error" ? AlertCircle : BanIcon;
  const label =
    labelOverride !== undefined
      ? labelOverride
      : variant === "error"
        ? t("status.error", { defaultValue: "Agent response failed." })
        : t("status.cancelled", { defaultValue: "Cancelled." });
  const isError = variant === "error";

  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg px-3 py-2 text-xs",
        isError
          ? "border-destructive/20 bg-destructive/10 text-destructive border"
          : "text-muted-foreground bg-muted/40",
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        {label && <span>{label}</span>}
        {detail && <div className={cn(label ? "mt-1" : "", "font-mono leading-relaxed break-words")}>{detail}</div>}
      </div>
    </div>
  );
}
