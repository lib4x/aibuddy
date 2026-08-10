import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

// Compact task starters — each is a one-line seed prompt. Clicking a chip drops
// its prompt into the composer above. Kept lean (title + prompt) since the
// landing renders them as chips, not cards.
interface StarterItem {
  titleKey: string;
  promptKey: string;
}

const STARTERS: StarterItem[] = [
  { titleKey: "guidance.research", promptKey: "guidance.researchPrompt" },
  { titleKey: "guidance.market", promptKey: "guidance.marketPrompt" },
  { titleKey: "guidance.draft", promptKey: "guidance.draftPrompt" },
  { titleKey: "guidance.analyze", promptKey: "guidance.analyzePrompt" },
  { titleKey: "guidance.report", promptKey: "guidance.reportPrompt" },
  { titleKey: "guidance.automate", promptKey: "guidance.automatePrompt" },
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
        <span className="border-border/60 bg-card/40 text-muted-foreground inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium">
          <span className="bg-primary size-1.5 rounded-full" aria-hidden />
          {t("guidance.modeBadge")}
        </span>

        <div className="flex flex-col items-center gap-4">
          <h1 className="font-prose text-foreground text-center text-4xl font-bold tracking-tight text-balance sm:text-5xl">
            {t("welcome")}
          </h1>
          <p className="text-muted-foreground max-w-2xl text-center text-base leading-relaxed text-pretty">
            {t("welcomeDescription")}
          </p>
        </div>
      </div>

      {children}

      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="text-muted-foreground mr-1 text-sm">{t("guidance.tryLabel")}</span>
        {STARTERS.map((item) => (
          <button
            key={item.titleKey}
            type="button"
            onClick={() => onSelect(t(item.promptKey))}
            className="border-border/60 bg-card/40 text-foreground hover:border-border hover:bg-accent cursor-pointer rounded-full border px-3.5 py-1.5 text-sm transition-colors"
          >
            {t(item.titleKey)}
          </button>
        ))}
        <button
          type="button"
          onClick={onViewAllSkills}
          className="text-muted-foreground hover:text-foreground group ml-1 inline-flex cursor-pointer items-center gap-1 text-sm transition-colors"
        >
          {t("guidance.allSkills")}
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </button>
      </div>
    </motion.div>
  );
}
