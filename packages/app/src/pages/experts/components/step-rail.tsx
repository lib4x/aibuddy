import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";

/**
 * Step rail — navigation, not decoration.
 *
 * Accessibility: a `<nav>` landmark wrapping an ordered list; the active step
 * carries `aria-current="step"`; a step you cannot reach yet is a real `disabled`
 * button (so it is skipped by tab order and announced as unavailable) rather than
 * a dimmed div. Completion is stated in text next to the progress bar because a
 * bar alone is not readable.
 */

export interface StepRailItem {
  id: string;
  title: string;
  sub: string;
  done: boolean;
  reachable: boolean;
}

export function StepRail({
  items,
  currentIndex,
  completion,
  gapSummary,
  onJump,
}: {
  items: readonly StepRailItem[];
  currentIndex: number;
  /** 0–100. */
  completion: number;
  gapSummary: string;
  onJump: (index: number) => void;
}) {
  const { t } = useTranslation("chat");

  return (
    <nav
      aria-label={t("experts.editor.rail.label")}
      className="bg-muted/30 hidden w-64 shrink-0 flex-col justify-between border-r px-4 py-6 lg:flex"
    >
      <ol className="flex flex-col gap-1">
        {items.map((item, index) => {
          const active = index === currentIndex;
          return (
            <li key={item.id}>
              <button
                type="button"
                disabled={!item.reachable}
                aria-current={active ? "step" : undefined}
                onClick={() => onJump(index)}
                className={cn(
                  "flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors",
                  "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                  active ? "bg-primary/10 ring-primary/15 ring-1" : item.reachable ? "hover:bg-muted/60" : "",
                  item.reachable ? "cursor-pointer" : "cursor-not-allowed opacity-50",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 flex size-5.5 shrink-0 items-center justify-center rounded-full border font-mono text-[10px] transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : item.done
                        ? "border-primary text-primary"
                        : "bg-muted text-muted-foreground border-transparent",
                  )}
                >
                  {item.done && !active ? (
                    <Check className="size-3" aria-hidden="true" />
                  ) : (
                    String(index + 1).padStart(2, "0")
                  )}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span
                    className={cn(
                      "text-sm font-medium",
                      active ? "text-primary font-semibold" : item.done ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                  <span className="text-muted-foreground text-xs leading-snug">{item.sub}</span>
                  {item.done && <span className="sr-only">{t("experts.editor.rail.done")}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="bg-card mt-6 flex flex-col gap-2 rounded-lg border p-3 shadow-xs">
        <div className="flex items-baseline justify-between">
          <span className="text-muted-foreground text-xs">{t("experts.editor.rail.completion")}</span>
          <span className="font-mono text-xs">{completion}%</span>
        </div>
        <Progress value={completion} aria-label={t("experts.editor.rail.completion")} className="h-1" />
        <p className="text-muted-foreground text-[11px] leading-relaxed text-pretty">{gapSummary}</p>
      </div>
    </nav>
  );
}
