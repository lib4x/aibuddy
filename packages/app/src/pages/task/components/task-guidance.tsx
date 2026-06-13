import type { ReactNode } from "react";
import { ArrowUpRight, CalendarClock, FileText, Mail, Table2, Telescope, TrendingUp } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export interface TaskGuidanceProps {
  onSelect: (text: string) => void;
  /**
   * The compose input — rendered as the visual hero between the headline and
   * the starter grid. The new-task landing is a single centered stack:
   * headline → input → starters.
   */
  children?: ReactNode;
}

interface StarterItem {
  icon: LucideIcon;
  /** Per-starter hue (cf. tmp/home.png). Full class strings — Tailwind can't interpolate. */
  iconClassName: string;
  /** Solid hue for the corner glow that blooms on hover. */
  glowClassName: string;
  titleKey: string;
  descKey: string;
  promptKey: string;
}

// Example task starters — operator-flavored seeds, not chatbot demos. Each card
// carries its own hue: a bare colored line-icon + a corner glow that blooms on
// hover. Clicking drops its prompt into the composer above.
const STARTERS: StarterItem[] = [
  {
    icon: Telescope,
    iconClassName: "text-blue-500 dark:text-blue-400",
    glowClassName: "bg-blue-500/25",
    titleKey: "guidance.research",
    descKey: "guidance.researchDesc",
    promptKey: "guidance.researchPrompt",
  },
  {
    icon: TrendingUp,
    iconClassName: "text-emerald-500 dark:text-emerald-400",
    glowClassName: "bg-emerald-500/25",
    titleKey: "guidance.market",
    descKey: "guidance.marketDesc",
    promptKey: "guidance.marketPrompt",
  },
  {
    icon: Mail,
    iconClassName: "text-violet-500 dark:text-violet-400",
    glowClassName: "bg-violet-500/25",
    titleKey: "guidance.draft",
    descKey: "guidance.draftDesc",
    promptKey: "guidance.draftPrompt",
  },
  {
    icon: Table2,
    iconClassName: "text-teal-500 dark:text-teal-400",
    glowClassName: "bg-teal-500/25",
    titleKey: "guidance.analyze",
    descKey: "guidance.analyzeDesc",
    promptKey: "guidance.analyzePrompt",
  },
  {
    icon: FileText,
    iconClassName: "text-sky-500 dark:text-sky-400",
    glowClassName: "bg-sky-500/25",
    titleKey: "guidance.report",
    descKey: "guidance.reportDesc",
    promptKey: "guidance.reportPrompt",
  },
  {
    icon: CalendarClock,
    iconClassName: "text-amber-500 dark:text-amber-400",
    glowClassName: "bg-amber-500/25",
    titleKey: "guidance.automate",
    descKey: "guidance.automateDesc",
    promptKey: "guidance.automatePrompt",
  },
];

export function TaskGuidance({ onSelect, children }: TaskGuidanceProps) {
  const { t } = useTranslation("task");

  return (
    <motion.div
      className="flex w-full flex-col items-center gap-8"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
    >
      <h1 className="text-foreground text-center text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
        {t("welcome")}
      </h1>

      {children}

      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {STARTERS.map((item) => (
          <button
            key={item.titleKey}
            type="button"
            onClick={() => onSelect(t(item.promptKey))}
            className={cn(
              "group border-border/60 bg-card/40 relative flex flex-col gap-3 overflow-hidden rounded-2xl border p-4 text-left",
              "hover:border-border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:shadow-black/5",
              "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none dark:hover:shadow-black/20",
            )}
          >
            {/* Corner glow — blooms in the card's hue on hover, clipped to the rounded card. */}
            <span
              className={cn(
                "pointer-events-none absolute -top-8 -right-8 size-24 rounded-full opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-100",
                item.glowClassName,
              )}
              aria-hidden
            />

            <div className="relative flex items-center justify-between">
              <item.icon
                className={cn("size-6 transition-transform duration-200 group-hover:scale-110", item.iconClassName)}
                strokeWidth={1.75}
                aria-hidden
              />
              <ArrowUpRight className="text-muted-foreground size-4 -translate-x-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
            </div>

            <div className="relative flex flex-col gap-1">
              <span className="text-foreground text-sm font-semibold">{t(item.titleKey)}</span>
              <span className="text-muted-foreground line-clamp-2 text-xs leading-snug">{t(item.descKey)}</span>
            </div>
          </button>
        ))}
      </div>
    </motion.div>
  );
}
