import type { LucideIcon } from "lucide-react";
import { AlertCircle, Ban, CheckCircle2, ClockAlert, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import type { AdminTaskStatus } from "@/contracts/admin.contract";

/**
 * Single source of truth for the admin task status palette — shared by the list
 * badge, the detail hero dot, and the stat-card emphasis so the visual language
 * is identical everywhere. Each status maps to one icon, one color, and whether
 * it animates (only `running` is live).
 */
export const TASK_STATUS_META: Record<
  AdminTaskStatus,
  { icon: LucideIcon; text: string; bg: string; dot: string; spin?: boolean }
> = {
  running: {
    icon: Loader2,
    text: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-500/10",
    dot: "bg-blue-500",
    spin: true,
  },
  awaiting_input: {
    icon: ClockAlert,
    text: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10",
    dot: "bg-amber-500",
  },
  completed: {
    icon: CheckCircle2,
    text: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10",
    dot: "bg-emerald-500",
  },
  failed: { icon: AlertCircle, text: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10", dot: "bg-rose-500" },
  aborted: { icon: Ban, text: "text-muted-foreground", bg: "bg-muted", dot: "bg-muted-foreground" },
};

export const TASK_STATUS_ORDER: AdminTaskStatus[] = ["running", "awaiting_input", "completed", "failed", "aborted"];

/** Pill badge — icon + localized label on a tinted background. */
export function TaskStatusBadge({ status, className }: { status: AdminTaskStatus; className?: string }) {
  const { t } = useTranslation("admin");
  const meta = TASK_STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium",
        meta.bg,
        meta.text,
        className,
      )}
    >
      <Icon className={cn("size-3.5", meta.spin && "animate-spin")} />
      {t(`tasks.status.${status}`)}
    </span>
  );
}

/** Live pulse dot — used in the detail hero where the status icon sits separately. */
export function TaskStatusDot({ status }: { status: AdminTaskStatus }) {
  const meta = TASK_STATUS_META[status];
  return (
    <span className="relative flex size-2.5">
      {meta.spin && (
        <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", meta.dot)} />
      )}
      <span className={cn("relative inline-flex size-2.5 rounded-full", meta.dot)} />
    </span>
  );
}
