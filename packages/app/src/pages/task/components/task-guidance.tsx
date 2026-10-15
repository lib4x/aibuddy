import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChevronRight, FileSpreadsheet, Telescope, TrendingUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

// Each starter presents a short summary and inserts its full prompt below.
interface StarterItem {
  titleKey: string;
  descriptionKey: string;
  promptKey: string;
  icon: LucideIcon;
  illustration: "research" | "market" | "analyze";
  accent: string;
}

const STARTERS: StarterItem[] = [
  {
    titleKey: "guidance.research",
    descriptionKey: "guidance.researchDesc",
    promptKey: "guidance.researchPrompt",
    icon: Telescope,
    illustration: "research",
    accent: "text-sky-500",
  },
  {
    titleKey: "guidance.market",
    descriptionKey: "guidance.marketDesc",
    promptKey: "guidance.marketPrompt",
    icon: TrendingUp,
    illustration: "market",
    accent: "text-amber-500",
  },
  {
    titleKey: "guidance.analyze",
    descriptionKey: "guidance.analyzeDesc",
    promptKey: "guidance.analyzePrompt",
    icon: FileSpreadsheet,
    illustration: "analyze",
    accent: "text-emerald-500",
  },
];

function StarterIllustration({ kind }: { kind: StarterItem["illustration"] }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 180"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      className="size-full"
    >
      {kind === "research" ? (
        <>
          <rect x="15" y="15" width="170" height="170" rx="5" />
          <path d="M57 15v170M100 15v170M143 15v170M15 57h170M15 100h170M15 143h170" opacity=".5" />
          <circle cx="100" cy="100" r="82" />
          <circle cx="100" cy="100" r="54" fill="currentColor" fillOpacity=".08" />
          <circle cx="100" cy="100" r="27" />
          <path d="m15 15 170 170M185 15 15 185" strokeDasharray="4 5" opacity=".6" />
        </>
      ) : kind === "market" ? (
        <>
          <rect x="25" y="35" width="150" height="115" rx="5" strokeDasharray="4 4" />
          <rect x="25" y="35" width="150" height="115" rx="5" transform="rotate(-12 100 92)" />
          <rect
            x="40"
            y="25"
            width="150"
            height="115"
            rx="5"
            transform="rotate(18 115 82)"
            fill="currentColor"
            fillOpacity=".06"
          />
        </>
      ) : (
        <>
          <rect
            x="47"
            y="22"
            width="112"
            height="138"
            rx="8"
            transform="rotate(8 103 91)"
            fill="currentColor"
            fillOpacity=".05"
          />
          <rect x="35" y="15" width="112" height="138" rx="8" className="fill-muted" />
          <path d="M52 38h45M52 48h27M52 126h78" strokeLinecap="round" />
          <rect x="55" y="94" width="14" height="22" rx="2" fill="currentColor" fillOpacity=".12" />
          <rect x="82" y="80" width="14" height="36" rx="2" fill="currentColor" fillOpacity=".18" />
          <rect x="109" y="62" width="14" height="54" rx="2" fill="currentColor" fillOpacity=".24" />
        </>
      )}
    </svg>
  );
}

export interface TaskGuidanceProps {
  /** Drops a starter prompt into the composer. */
  onSelect: (text: string) => void;
  /**
   * The compose input, rendered below the headline and starter cards.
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

      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-[1.65fr_1fr]">
        {STARTERS.map((item) => {
          const Icon = item.icon;
          const featured = item.illustration === "analyze";
          return (
            <button
              key={item.titleKey}
              type="button"
              onClick={() => onSelect(t(item.promptKey))}
              className={cn(
                "card group bg-muted/60 hover:bg-muted focus-visible:ring-ring focus-visible:ring-offset-background relative isolate flex min-h-36 cursor-pointer overflow-hidden rounded-xl p-5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none sm:p-6",
                featured
                  ? "flex-col items-center justify-center text-center sm:col-start-2 sm:row-span-2 sm:row-start-1"
                  : "flex-col items-start justify-center sm:col-start-1",
              )}
            >
              <div
                className={cn(
                  "text-muted-foreground/25 pointer-events-none motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105",
                  featured
                    ? "mb-3 h-32 w-36 sm:h-36 sm:w-40"
                    : "absolute -right-10 -bottom-7 -z-10 size-44 opacity-60 sm:opacity-100",
                )}
              >
                <StarterIllustration kind={item.illustration} />
              </div>
              <div className={cn("flex flex-col gap-1.5", !featured && "w-3/4")}>
                <span className="text-foreground flex items-center gap-1.5 text-base font-semibold">
                  <Icon className={cn("shrink-0", featured ? "size-4" : "size-5", item.accent)} aria-hidden />
                  {t(item.titleKey)}
                  <ChevronRight
                    className="size-4 shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </span>
                <span className="text-muted-foreground text-sm leading-relaxed">{t(item.descriptionKey)}</span>
              </div>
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
