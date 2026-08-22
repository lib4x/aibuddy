import { scoreOpportunity } from "@aibuddy/common";

import { cn } from "@/lib/utils";

import { COMPANIES, JOB_TITLES, OPPS, SIG, type Company, type Density, type Fresh, type Opp, type SigKey } from "../data";
import { SIG_TONE } from "../styles";

/**
 * 综合分 = 信号强度 40% + 时效 25% + 业务匹配 35%（v3.2）—— 复用 @aibuddy/common
 * 的 `scoreOpportunity`，与后端 agent 侧算分同一实现。`companiesById` 默认走
 * mock 常量；接后端时页面传入拉取并适配后的 map。
 */
export function scored(
  o: Opp,
  companiesById: Record<string, Company> = COMPANIES,
): Opp & { total: number; coId: string; coData: Company; company: string } {
  const coData = companiesById[o.co];
  return {
    ...o,
    total: scoreOpportunity({ signalStrength: o.s, freshness: o.f, fit: o.fit, fitPending: o.fitPending }),
    coId: o.co,
    coData,
    company: coData.name,
  };
}

export type ScoredOpp = ReturnType<typeof scored>;

export interface FilterInput {
  q: string;
  industry: string;
  sigs: SigKey[];
  minScore: number;
  fresh: Fresh | "all";
  showReverseSignals?: boolean;
}

export function filterOpps(
  f: FilterInput,
  opps: Opp[] = OPPS,
  companiesById: Record<string, Company> = COMPANIES,
): ScoredOpp[] {
  const q = f.q.trim();
  return opps
    .map((o) => scored(o, companiesById))
    .filter((o) => {
      if (f.industry !== "all" && !o.coData.industry.includes(f.industry)) return false;
      if (f.sigs.length && !f.sigs.includes(o.sig)) return false;
      if (o.total < f.minScore) return false;
      if (f.fresh !== "all" && o.fresh !== f.fresh) return false;
      if (f.showReverseSignals === false && o.sig === "risk") return false;
      if (q && !(o.company + o.title + o.summary).includes(q)) return false;
      return true;
    })
    .sort((a, b) => b.total - a.total);
}

export interface OppVM {
  id: string;
  company: string;
  coId: string;
  initial: string;
  industry: string;
  stage: string;
  meta: string;
  title: string;
  short: string;
  summary: string;
  time: string;
  sigLabel: string;
  sigBadgeClass: string;
  sourceLine: string;
  score: number;
  priority: string;
  fee: string;
  culture: string[];
  decision: string;
  showSummary: boolean;
  showFull: boolean;
  bars: { labelKey: "signal" | "freshness" | "fit"; value: number; fillClass: string }[];
  cardClass: string;
  logoClass: string;
  scoreClass: string;
  scoreSmallClass: string;
  prioClass: string;
  claimClass: string;
  miniClaimClass: string;
  claimed: boolean;
  jobs: { id: string; name: string }[];
}

const SIG_BADGE_BASE = "rounded-full px-2 py-0.5 text-xs font-medium";

/**
 * 商机卡片的视图模型 —— 与设计稿 oppVM() 一一对应。
 * 分离出来是因为信息流、优先级看板、商机看板三处共用同一份派生。
 */
export function oppVM(
  o: ScoredOpp,
  opts: { density: Density; claimedBy?: string; showScoreBreakdown?: boolean },
): OppVM {
  const d = opts.density;
  const claimedBy = opts.claimedBy;
  const breakdown = opts.showScoreBreakdown !== false;

  return {
    id: o.id,
    company: o.company,
    coId: o.coId,
    initial: o.coData.initial,
    industry: o.coData.industry,
    stage: o.coData.stage,
    meta: o.coData.size + " · " + o.coData.city,
    title: o.title,
    short: o.title.length > 22 ? o.title.slice(0, 22) + "…" : o.title,
    summary: o.summary,
    time: o.time,
    sigLabel: SIG[o.sig].n,
    sigBadgeClass: cn(SIG_BADGE_BASE, SIG_TONE[o.sig]),
    sourceLine: o.source + " · " + o.time,
    score: o.total,
    priority: o.total >= 85 ? "P0" : o.total >= 70 ? "P1" : "P2",
    fee: o.fee,
    culture: o.coData.culture.map((c) => c.tag),
    decision: o.coData.people.map((p) => p.name + "（" + p.role + "）").join(" · "),
    showSummary: d !== "compact",
    showFull: d === "full",
    bars: breakdown
      ? [
          { labelKey: "signal", value: o.s, fillClass: "bg-foreground" },
          { labelKey: "freshness", value: o.f, fillClass: "bg-foreground" },
          { labelKey: "fit", value: o.fit, fillClass: o.fit < 50 ? "bg-destructive" : "bg-foreground" },
        ]
      : [],
    cardClass: cn(
      "rounded-[12px] border bg-card shadow-sm",
      d === "compact" ? "px-4 py-3.5" : "px-5 py-[18px]",
      o.sig === "risk" ? "border-destructive/30" : "border-border",
    ),
    logoClass: cn(
      "flex shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-foreground",
      d === "compact" ? "h-8 w-8" : "h-10 w-10",
    ),
    scoreClass: "text-2xl font-semibold tracking-tight text-foreground",
    scoreSmallClass: cn("text-xs font-semibold", o.total >= 85 ? "text-foreground" : "text-muted-foreground"),
    prioClass: cn(
      "text-2xs ml-auto rounded-[4px] px-1.5 py-px font-semibold",
      o.total >= 85 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
    ),
    claimClass: cn(
      "h-7.5 flex-1 rounded-md border-none px-2 text-xs font-medium whitespace-nowrap",
      claimedBy ? "bg-muted text-muted-foreground cursor-default" : "bg-primary text-primary-foreground cursor-pointer",
    ),
    miniClaimClass: cn(
      "cursor-pointer rounded-full border-none px-2.5 py-[3px] text-xs font-medium",
      claimedBy ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
    ),
    claimed: Boolean(claimedBy),
    jobs: o.jobs.map((j) => ({ id: j, name: JOB_TITLES[j] || j })),
  };
}
