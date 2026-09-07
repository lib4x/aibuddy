import { Fragment, useState, type ReactNode } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// SealedCluster — the read-only display for a task's IMMUTABLE bindings
// (planning + model), captured at create and fixed for the task's life.
//
// It speaks the SAME visual language as the rest of the footer: a transparent
// pill, muted text, hover → `bg-accent` — no boxed fill/border that would read
// as a foreign card dropped into the control row. What marks it as "sealed" is
// only a small lead lock (stated once, not a padlock per value) and a hairline
// splitting the bindings — light touches, not a container. Click opens a
// read-only popover: each binding as a label/value row + one shared reason line.
// Locked = 契约, editable = 资源 — the lock + register say which.
//
// Order is the caller's (composer passes planning → model). Lives in the footer
// `@container/bar`, so values collapse to icon-only under `@xl/bar` like every
// other control there; the lead lock + icons stay visible.
// ─────────────────────────────────────────────

export interface SealedSegment {
  /** Leading glyph (provider logo / planning-mode icon). Sized by the caller. */
  icon: ReactNode;
  /** Category label — shown only in the popover (e.g. "Model", "Planning"). */
  label: string;
  /** The bound value — shown inline (collapsible) + in the popover (e.g. "Claude Sonnet 4.6"). */
  value: string;
}

export function SealedCluster({ segments }: { segments: SealedSegment[] }) {
  const { t } = useTranslation("task");
  const [open, setOpen] = useState(false);
  if (segments.length === 0) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground hover:bg-accent inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 text-xs font-medium transition-colors"
        >
          <Lock className="size-3 shrink-0 opacity-70" />
          {segments.map((seg, i) => (
            <Fragment key={seg.label}>
              {i > 0 && <span className="bg-border/70 h-3 w-px shrink-0" aria-hidden />}
              <span className="flex items-center gap-1.5" title={seg.value}>
                {seg.icon && <span className="flex shrink-0 items-center opacity-90">{seg.icon}</span>}
                <span className="hidden max-w-28 truncate @xl/bar:inline">{seg.value}</span>
              </span>
            </Fragment>
          ))}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-64 overflow-hidden p-0">
        <div className="border-border/50 flex items-center gap-2 border-b px-3 py-2.5 text-xs font-semibold">
          <Lock className="size-3" />
          <span className="text-foreground">{t("capability.locked")}</span>
        </div>
        <div className="px-3 py-2.5">
          <dl className="grid gap-2">
            {segments.map((seg) => (
              <div className="flex items-center gap-2" key={seg.label}>
                {seg.icon && <span className="text-muted-foreground flex shrink-0 items-center">{seg.icon}</span>}
                <dt className="text-muted-foreground text-xs">{seg.label}</dt>
                <dd className="text-foreground ml-auto truncate text-sm font-medium">{seg.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground mt-2.5 text-xs leading-relaxed">{t("locked.reason")}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
