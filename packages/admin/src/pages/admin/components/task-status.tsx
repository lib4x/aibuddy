import type { LucideIcon } from "lucide-react";
import { AlertCircle, Ban, CheckCircle2, ClockAlert, Loader2, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTaskStatus } from "@aibuddy/web-admin/contracts/admin.contract";

/**
 * Single source of truth for the admin task status palette — shared by the list
 * badge and the stat-card emphasis so the visual language is identical everywhere.
 * Each status maps to one icon and one color; `spin` marks the live status (`running`).
 */
export const TASK_STATUS_META: Record<AdminTaskStatus, { icon: LucideIcon; text: string; bg: string; spin?: boolean }> =
  {
    running: {
      icon: Loader2,
      text: "text-blue-600 dark:text-blue-400",
      bg: "bg-blue-500/10",
      spin: true,
    },
    awaiting_input: {
      icon: ClockAlert,
      text: "text-amber-600 dark:text-amber-400",
      bg: "bg-amber-500/10",
    },
    completed: {
      icon: CheckCircle2,
      text: "text-emerald-600 dark:text-emerald-400",
      bg: "bg-emerald-500/10",
    },
    failed: { icon: AlertCircle, text: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10" },
    aborted: { icon: Ban, text: "text-muted-foreground", bg: "bg-muted" },
    // 服务器停机打断 —— 与用户主动 aborted 视觉区分(violet + 拔插头图标)。
    interrupted: { icon: Unplug, text: "text-violet-600 dark:text-violet-400", bg: "bg-violet-500/10" },
  };

export const TASK_STATUS_ORDER: AdminTaskStatus[] = [
  "running",
  "awaiting_input",
  "completed",
  "failed",
  "aborted",
  "interrupted",
];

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
