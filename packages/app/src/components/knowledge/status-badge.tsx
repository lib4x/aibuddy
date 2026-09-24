import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { KnowledgeDocumentStatus } from "@aibuddy/common";

import { cn } from "@/lib/utils";

const DOT_STYLES: Record<Exclude<KnowledgeDocumentStatus, "converting">, { text: string; dot: string }> = {
  ready: { text: "text-green-600 dark:text-green-400", dot: "bg-green-500" },
  pending: { text: "text-amber-600 dark:text-amber-400", dot: "bg-amber-500" },
  rejected: { text: "text-destructive", dot: "bg-destructive" },
  failed: { text: "text-destructive", dot: "bg-destructive" },
  superseded: { text: "text-muted-foreground", dot: "bg-muted-foreground/50" },
};

/**
 * Dot-chip status — quiet semantic color (text + dot only, never a filled block).
 * A binary original being converted reads as its own state (sky + spinner); the
 * brief text-ingest window keeps the generic "processing" label (amber).
 */
export function StatusBadge({
  status,
  processing = false,
  label,
}: {
  status: KnowledgeDocumentStatus;
  processing?: boolean;
  /** Override the label (e.g. "Current" on the revision timeline). */
  label?: string;
}) {
  const { t } = useTranslation("knowledge");
  const base = "inline-flex items-center gap-1.5 text-xs font-medium";

  if (status === "converting" || processing) {
    const converting = status === "converting";
    return (
      <span className={cn(base, converting ? "text-sky-600 dark:text-sky-400" : "text-amber-600 dark:text-amber-400")}>
        <Loader2 className="size-2.5 animate-spin" />
        {label ?? t(converting ? "status.converting" : "status.processing")}
      </span>
    );
  }

  const s = DOT_STYLES[status];
  return (
    <span className={cn(base, s.text)}>
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {label ?? t(`status.${status}`)}
    </span>
  );
}
