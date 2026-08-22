import { useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// LockedChip — the read-only display for a task's IMMUTABLE settings (model /
// approval / planning), captured at create and fixed for the task's life.
//
// Design: distinguish locked-vs-editable by REGISTER, not by a per-chip padlock.
// In an existing task these settings are metadata/status, not controls — so the
// chip sits in a quiet, PASSIVE register (muted text, no accent hover-fill) that
// reads as information rather than an action button, unlike the editable
// capability buttons beside it. The chip shows the VALUE ("Claude Sonnet 4.6")
// where the editable control shows a category label ("Approval") — "what it's set
// to" vs "click to set". The lock semantics live only in the on-demand popover
// header (Lock + "已锁定" + why), seen once when inspected — not repeated across
// the bar. Locked = 契约, editable = 资源 — the register says which.
//
// Lives in the composer footer's `@container/bar`, so the value collapses to
// icon-only under the breakpoint like every other control there.
// ─────────────────────────────────────────────

export function LockedChip({
  icon,
  label,
  value,
  // Width at which the value un-collapses (footer `@container/bar`). Short values
  // (approval / planning) surface early at `@xl`; the long model name stays the
  // footer's pressure valve, collapsed to icon-only until `@3xl` so labels never
  // overflow into an overlap at a narrow (panel-open) composer width.
  collapseAt = "xl",
}: {
  icon: ReactNode;
  label: string;
  value: string;
  collapseAt?: "xl" | "3xl";
}) {
  const { t } = useTranslation("task");
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={value}
          className="text-muted-foreground/70 hover:text-foreground inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 text-xs font-medium transition-colors"
        >
          <span className="flex shrink-0 items-center opacity-80">{icon}</span>
          <span className={cn("hidden max-w-32 truncate", collapseAt === "3xl" ? "@3xl/bar:inline" : "@xl/bar:inline")}>
            {value}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={8} className="w-64 overflow-hidden p-0">
        <div className="border-border/50 flex items-center gap-2 border-b px-3 py-2.5 text-xs font-semibold">
          <span className="flex shrink-0 items-center">{icon}</span>
          <span className="text-foreground">{label}</span>
          <span className="text-muted-foreground/70 ml-auto inline-flex items-center gap-1 font-normal">
            <Lock className="size-3" />
            {t("capability.locked")}
          </span>
        </div>
        <div className="px-3 py-2.5">
          <p className="text-foreground text-sm">{value}</p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{t("locked.reason")}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
