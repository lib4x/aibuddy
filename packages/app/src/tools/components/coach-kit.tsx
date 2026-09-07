"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MatchDimension, RequirementVerdict } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

/**
 * Coach-kit — the shared render primitives for the career / matching tool family.
 *
 * The `matching` + `career_coach` tools are one funnel (匹配分析 → 简历优化 → 面试准备 →
 * 模拟面试 → 复盘). Their four ASSET outputs (save_match / resume_suggest / interview_prep /
 * interview_finish) all render as an always-shown **MilestoneCard**: a skin-aware headed panel
 * with a unified score motif (`ScoreDial`) and a fixed action footer. This file holds every piece
 * those four cards share so the family reads as one system, not four bespoke layouts.
 *
 * Height discipline: a card's default body is a compact summary; heavier detail (full requirement
 * evidence, every question, per-question reviews) goes in `more`, revealed under a toggle and capped
 * to `max-h-64` scroll — mirroring `CollapsibleToolLine`'s cap so no card grows unbounded.
 */

// ── Score band (one scale for every score/grade across the family) ──

export type ScoreBand = "hi" | "mid" | "lo";

export function scoreBand(score: number): ScoreBand {
  if (score >= 80) return "hi";
  if (score >= 60) return "mid";
  return "lo";
}

const BAND_TEXT: Record<ScoreBand, string> = {
  hi: "text-success",
  mid: "text-warning",
  lo: "text-destructive",
};
const BAND_FILL: Record<ScoreBand, string> = {
  hi: "bg-success",
  mid: "bg-warning",
  lo: "bg-destructive",
};

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, n));
}

// ── Section label — small uppercase divider inside a card body ──

export function Sec({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground text-2xs mt-3 mb-1.5 font-bold tracking-wide uppercase first:mt-0">
      {children}
    </div>
  );
}

// ── ScoreDial — the family's one score motif, four shapes ──

function ScoreRing({ pct, band, children }: { pct: number; band: ScoreBand; children: ReactNode }) {
  return (
    <div className="relative grid size-11 place-items-center">
      <svg viewBox="0 0 36 36" className="size-11 -rotate-90">
        <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" strokeWidth="3" className="text-muted/25" />
        <circle
          cx="18"
          cy="18"
          r="15.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${clampPct(pct)} 100`}
          className={cn("transition-[stroke-dasharray] duration-500", BAND_TEXT[band])}
        />
      </svg>
      <span className="absolute font-semibold tabular-nums">{children}</span>
    </div>
  );
}

export type ScoreDialProps =
  | { kind: "score"; score: number }
  | { kind: "projection"; from: number; to: number }
  | { kind: "grade"; grade: string; score: number }
  | { kind: "count"; value: number | string; unit: string };

/**
 * The unified score figure a milestone card shows top-right.
 *   score      — a single 0-100 match score (匹配分析)
 *   projection — from → to with a lift chip (简历优化: 72 → 85 +13)
 *   grade      — a letter grade beside the numeric ring (面试复盘: B+ / 83)
 *   count      — a non-score tally, NO ring (面试准备: 6 题) — a ring means "how good", never a count.
 */
export function ScoreDial(props: ScoreDialProps) {
  if (props.kind === "count") {
    return (
      <div className="text-muted-foreground shrink-0 text-right text-xs leading-tight">
        <span className="text-foreground block font-mono text-lg font-bold tabular-nums">{props.value}</span>
        {props.unit}
      </div>
    );
  }
  if (props.kind === "grade") {
    const band = scoreBand(props.score);
    return (
      <div className="flex shrink-0 items-center gap-2">
        <span className={cn("font-mono text-2xl leading-none font-extrabold", BAND_TEXT[band])}>{props.grade}</span>
        <ScoreRing pct={props.score} band={band}>
          <span className="text-sm">{props.score}</span>
        </ScoreRing>
      </div>
    );
  }
  if (props.kind === "projection") {
    const band = scoreBand(props.to);
    const lift = props.to - props.from;
    return (
      <div className="flex shrink-0 items-center gap-2">
        <div className="flex flex-col items-end gap-1">
          <span className="text-muted-foreground font-mono text-xs tabular-nums">
            {props.from} → <span className="text-foreground font-semibold">{props.to}</span>
          </span>
          {lift > 0 ? (
            <span className="text-success bg-success/10 rounded-full px-1.5 font-mono text-2xs font-bold tabular-nums">
              +{lift}
            </span>
          ) : null}
        </div>
        <ScoreRing pct={props.to} band={band}>
          <span className="text-sm">{props.to}</span>
        </ScoreRing>
      </div>
    );
  }
  const band = scoreBand(props.score);
  return (
    <div className="shrink-0">
      <ScoreRing pct={props.score} band={band}>
        <span className="text-sm">{props.score}</span>
      </ScoreRing>
    </div>
  );
}

// ── VerdictBar — segmented met/partial/unmet summary of requirement hits ──

export function VerdictBar({ met, partial, unmet }: { met: number; partial: number; unmet: number }) {
  const { t } = useTranslation("common");
  const total = met + partial + unmet;
  if (total === 0) return null;
  return (
    <div className="flex items-center gap-2.5">
      <span className="bg-muted flex h-1.5 flex-1 overflow-hidden rounded-full">
        {met > 0 ? <span className="bg-success" style={{ flexGrow: met }} /> : null}
        {partial > 0 ? <span className="bg-warning" style={{ flexGrow: partial }} /> : null}
        {unmet > 0 ? <span className="bg-destructive" style={{ flexGrow: unmet }} /> : null}
      </span>
      <span className="flex gap-2 font-mono text-2xs tabular-nums">
        <span className="text-success">{t("tools.matching.metN", { count: met, defaultValue: `${met} 满足` })}</span>
        {partial > 0 ? (
          <span className="text-warning">
            {t("tools.matching.partialN", { count: partial, defaultValue: `${partial} 待核` })}
          </span>
        ) : null}
        {unmet > 0 ? (
          <span className="text-destructive">
            {t("tools.matching.unmetN", { count: unmet, defaultValue: `${unmet} 缺` })}
          </span>
        ) : null}
      </span>
    </div>
  );
}

// ── DimensionBars — labeled 0-100 bars (match dimensions / review dimensions) ──

export function DimensionBars({ dims }: { dims: MatchDimension[] }) {
  return (
    <div className="flex flex-col gap-2">
      {dims.map((d, i) => {
        const band = scoreBand(d.value);
        return (
          <div key={i} className="grid grid-cols-[56px_1fr_26px] items-center gap-2.5">
            <span className="text-muted-foreground truncate text-xs">{d.label}</span>
            <span className="bg-muted block h-1 overflow-hidden rounded-full">
              <span
                className={cn("block h-full rounded-full", BAND_FILL[band])}
                style={{ width: `${clampPct(d.value)}%` }}
              />
            </span>
            <span className="text-foreground/80 text-2xs text-right font-semibold tabular-nums">{d.value}</span>
          </div>
        );
      })}
    </div>
  );
}

// ── VerdictRow — one requirement hit + its evidence citation ──

const VMARK: Record<RequirementVerdict, string> = { met: "✓", partial: "~", unmet: "✕" };
const VMARK_CLS: Record<RequirementVerdict, string> = {
  met: "bg-success/12 text-success",
  partial: "bg-warning/15 text-warning",
  unmet: "bg-destructive/12 text-destructive",
};

export function VerdictRow({
  requirement,
  verdict,
  evidence,
  evidenceSource,
}: {
  requirement: string;
  verdict: RequirementVerdict;
  evidence?: string;
  evidenceSource?: string;
}) {
  return (
    <div className="grid grid-cols-[16px_1fr] items-start gap-2.5">
      <span
        className={cn(
          "text-2xs mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full font-bold",
          VMARK_CLS[verdict],
        )}
      >
        {VMARK[verdict]}
      </span>
      <div className="min-w-0">
        <div className="text-foreground text-xs">{requirement}</div>
        {evidence ? (
          <div className="border-border text-muted-foreground mt-1 border-l-2 pl-2 text-2xs leading-relaxed">
            {evidenceSource ? <span className="text-primary font-semibold">{evidenceSource}：</span> : null}
            {evidence}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── MilestoneCard — the shared always-shown asset shell ──

const TONE_GLYPH: Record<"indigo" | "green", string> = {
  indigo: "bg-primary/10 text-primary",
  green: "bg-success/12 text-success",
};

export interface MilestoneCardProps {
  icon: ReactNode;
  tone?: "indigo" | "green";
  title: string;
  subtitle?: ReactNode;
  /** The score motif rendered top-right. */
  dial?: ReactNode;
  /** Always-visible compact body. */
  children?: ReactNode;
  /** Heavier detail, revealed under `moreLabel`, capped to max-h-64 scroll. */
  more?: ReactNode;
  moreLabel?: string;
  /** Action row — pinned footer with its own divider + tint. */
  footer?: ReactNode;
}

export function MilestoneCard({
  icon,
  tone = "indigo",
  title,
  subtitle,
  dial,
  children,
  more,
  moreLabel,
  footer,
}: MilestoneCardProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="surface-elevated bg-card overflow-hidden rounded-xl">
      <div className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-md", TONE_GLYPH[tone])}>{icon}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-foreground truncate text-sm font-semibold">{title}</span>
          {subtitle ? <span className="text-muted-foreground truncate text-xs">{subtitle}</span> : null}
        </div>
        {dial}
      </div>

      {children ? <div className="flex flex-col px-4 pb-3.5">{children}</div> : null}

      {more ? (
        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex cursor-pointer items-center gap-1.5 rounded-md py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            {moreLabel}
            <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </button>
          {open ? (
            <ScrollAreaShadow className="mt-1.5" viewportClassName="max-h-64 overscroll-contain" scrollBarSize={6}>
              <div className="pr-2.5">{more}</div>
            </ScrollAreaShadow>
          ) : null}
        </div>
      ) : null}

      {footer ? (
        <div className="border-border/60 bg-muted/30 flex items-center gap-2 border-t px-4 py-2.5">{footer}</div>
      ) : null}
    </div>
  );
}

// ── Action buttons for the footer (AI-native: send intent to the agent) ──

export function CardButton({
  children,
  variant = "primary",
  disabled,
  onClick,
}: {
  children: ReactNode;
  variant?: "primary" | "ghost";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary"
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : "text-muted-foreground border-border hover:text-foreground hover:border-muted-foreground/40 border",
      )}
    >
      {children}
    </button>
  );
}
