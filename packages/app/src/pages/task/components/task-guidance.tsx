import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, PenLine, Telescope, TrendingUp } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

// Task starters — three classic seed prompts. Clicking a card drops its full
// prompt into the composer above. Each card shows the leading glyph + a short
// title + a preview of the actual prompt, so the user sees exactly what will be
// inserted (not just an abstract label). Kept to three so the row reads as a
// curated set, not an exhaustive menu — the "All skills" link covers the rest.
interface StarterItem {
  titleKey: string;
  promptKey: string;
  icon: LucideIcon;
}

const STARTERS: StarterItem[] = [
  { titleKey: "guidance.research", promptKey: "guidance.researchPrompt", icon: Telescope },
  { titleKey: "guidance.market", promptKey: "guidance.marketPrompt", icon: TrendingUp },
  { titleKey: "guidance.draft", promptKey: "guidance.draftPrompt", icon: PenLine },
];

export interface TaskGuidanceProps {
  /** Drops a starter prompt into the composer. */
  onSelect: (text: string) => void;
  /** Navigates to the full skills library ("all skills" link). */
  onViewAllSkills: () => void;
  /**
   * The compose input — rendered as the visual hero between the subtitle and
   * the starter chips. The new-task landing is a single centered stack:
   * badge → headline → subtitle → input → starters.
   */
  children?: ReactNode;
}

export function TaskGuidance({ onSelect, onViewAllSkills, children }: TaskGuidanceProps) {
  const { t } = useTranslation("task");

  return (
    <motion.div
      className="flex w-full flex-col items-center gap-8"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
    >
      <div className="flex flex-col items-center gap-6">
        <div className="flex flex-col items-center gap-4">
          <h1 className="font-prose from-foreground to-foreground/65 bg-gradient-to-b bg-clip-text text-center text-4xl font-bold tracking-tight text-balance text-transparent sm:text-5xl">
            {t("welcome")}
          </h1>
          <p className="text-muted-foreground max-w-2xl text-center text-base leading-relaxed text-pretty">
            {t("welcomeDescription")}
          </p>
        </div>
      </div>

      {/* Composer is the hero — a soft primary-tinted glow hugs it so the eye
          lands here first, above the starter grid. Purely decorative sibling;
          doesn't affect the input's own layout. */}
      <div className="relative w-full">
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-4 -inset-y-3 rounded-[1.75rem] bg-[radial-gradient(ellipse_at_center,color-mix(in_oklch,var(--primary)_12%,transparent),transparent_72%)] opacity-70 blur-2xl dark:opacity-45"
        />
        {children}
      </div>

      <div className="flex w-full flex-col gap-3">
        <div className="flex items-center justify-between px-1">
          <span className="text-muted-foreground text-xs font-medium tracking-wide">{t("guidance.tryLabel")}</span>
          <button
            type="button"
            onClick={onViewAllSkills}
            className="text-muted-foreground hover:text-foreground group inline-flex cursor-pointer items-center gap-1 text-sm transition-colors"
          >
            {t("guidance.allSkills")}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </button>
        </div>

        <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-3">
          {STARTERS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.titleKey}
                type="button"
                onClick={() => onSelect(t(item.promptKey))}
                className="group border-border/60 bg-card/50 hover:border-border flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 text-left shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center gap-2">
                  <Icon className="text-primary size-4 shrink-0" aria-hidden />
                  <span className="text-foreground text-sm font-medium">{t(item.titleKey)}</span>
                </div>
                <span className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">{t(item.promptKey)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
