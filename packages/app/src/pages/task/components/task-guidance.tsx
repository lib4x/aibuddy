import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { FileSpreadsheet, Telescope, TrendingUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";

// Task starters — three classic seed prompts. Clicking a card drops its full
// prompt into the composer above. Each card shows the leading glyph + a short
// title + a preview of the actual prompt, so the user sees exactly what will be
// inserted (not just an abstract label). Kept to three so the row reads as a
// curated set, not an exhaustive menu.
interface StarterItem {
  titleKey: string;
  promptKey: string;
  icon: LucideIcon;
}

const STARTERS: StarterItem[] = [
  { titleKey: "guidance.research", promptKey: "guidance.researchPrompt", icon: Telescope },
  { titleKey: "guidance.market", promptKey: "guidance.marketPrompt", icon: TrendingUp },
  { titleKey: "guidance.analyze", promptKey: "guidance.analyzePrompt", icon: FileSpreadsheet },
];

export interface TaskGuidanceProps {
  /** Drops a starter prompt into the composer. */
  onSelect: (text: string) => void;
  /**
   * The compose input — rendered as the visual hero between the subtitle and
   * the starter chips. The new-task landing is a single centered stack:
   * badge → headline → subtitle → input → starters.
   */
  children?: ReactNode;
}

// How long each phrase holds before rolling to the next.
const ROTATE_MS = 2400;

// The hero statement: a fixed prefix ("我帮你" / "Let me") followed by a
// filled, primary-tinted box whose word cycles through what the agent does
// (调研 → 写报告 → 起草邮件 → …). The word rolls vertically — a slot-machine swap
// that reads as "one buddy, many jobs". The box width is FIXED to the widest
// phrase (all phrases stacked invisibly reserve it) so it never resizes as the
// word changes — a shifting box would flicker. Replaces the old static title;
// the rotating verb is the whole point of the redesign.
function RotatingHeadline() {
  const { t } = useTranslation("task");
  const phrases = t("hero.phrases", { returnObjects: true }) as string[];
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (phrases.length <= 1) return;
    const id = setInterval(() => setIndex((n) => (n + 1) % phrases.length), ROTATE_MS);
    return () => clearInterval(id);
  }, [phrases.length]);

  const phrase = phrases[index] ?? "";

  return (
    <h1 className="font-heading flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center text-4xl font-bold tracking-tight sm:text-5xl">
      <span className="text-foreground">{t("hero.prefix")}</span>
      <span className="bg-primary text-primary-foreground relative inline-grid overflow-hidden rounded-xl px-3 py-1">
        {/* Sizers: every phrase stacked in the same grid cell, invisible — the
            grid column grows to the widest, pinning the box to a constant width
            regardless of which word is showing. */}
        {phrases.map((p) => (
          <span key={p} aria-hidden className="invisible col-start-1 row-start-1 whitespace-nowrap">
            {p}
          </span>
        ))}
        {/* Visible layer: the current word rolls in/out within the reserved cell. */}
        <span className="col-start-1 row-start-1 flex items-center justify-center">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={phrase}
              initial={{ y: "70%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "-70%", opacity: 0 }}
              transition={{ duration: 0.3, ease: "easeOut" }}
              className="whitespace-nowrap"
            >
              {phrase}
            </motion.span>
          </AnimatePresence>
        </span>
      </span>
    </h1>
  );
}

export function TaskGuidance({ onSelect, children }: TaskGuidanceProps) {
  const { t } = useTranslation("task");

  return (
    <motion.div
      className="flex w-full flex-col items-center gap-8"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
    >
      <div className="flex flex-col items-center gap-4">
        <RotatingHeadline />
        <p className="text-muted-foreground max-w-2xl text-center text-base leading-relaxed text-pretty">
          {t("welcomeDescription")}
        </p>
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

      {/* Composer sits last — the funnel's payoff after pitch (headline) and
          examples (starters). A starter fills THIS input just below it, and its
          low position mirrors the detail page's bottom-anchored composer, so the
          input doesn't jump on new→detail navigation. The soft primary glow
          keeps it the visual CTA. Decorative sibling; no layout effect. */}
      <div className="relative w-full">
        <div
          aria-hidden
          className="pointer-events-none absolute -inset-x-4 -inset-y-3 rounded-[1.75rem] bg-[radial-gradient(ellipse_at_center,color-mix(in_oklch,var(--primary)_12%,transparent),transparent_72%)] opacity-70 blur-2xl dark:opacity-45"
        />
        {children}
      </div>
    </motion.div>
  );
}
