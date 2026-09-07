import { normalizeFacetValue, scoreOpportunity } from "@aibuddy/common";

import { selectByFilters, type FilterDef, type FilterState } from "@/lib/filter";
import { cn } from "@/lib/utils";

import { COMPANIES, JOB_TITLES, OPPS, SIG, type Company, type Density, type Opp, type SigKey } from "../data";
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

/** The opportunity-radar filter set, as data — consumed by the shared `@/lib/filter` engine. */
export const OPP_FILTERS: FilterDef<ScoredOpp>[] = [
  {
    kind: "enum",
    id: "industry",
    labelKey: "filter.industry",
    get: (o) => o.coData.industry,
    match: "includes",
    allLabelKey: "industry.all",
    source: [
      { id: "AI", labelKey: "industry.ai" },
      { id: "医疗", labelKey: "industry.medical" },
      { id: "创新药", labelKey: "industry.pharma" },
    ],
  },
  {
    kind: "multi",
    id: "sigs",
    labelKey: "filter.signalType",
    get: (o) => o.sig,
    source: (Object.keys(SIG) as SigKey[]).map((k) => ({ id: k, labelKey: `sig.${k}` })),
  },
  { kind: "min", id: "minScore", labelKey: "filter.score", get: (o) => o.total, min: 40, max: 95, step: 1 },
  {
    kind: "enum",
    id: "fresh",
    labelKey: "filter.freshness",
    get: (o) => o.fresh,
    allLabelKey: "fresh.all",
    source: [
      { id: "today", labelKey: "fresh.today" },
      { id: "week", labelKey: "fresh.week" },
      { id: "month", labelKey: "fresh.month" },
    ],
  },
];

/**
 * Score → structured-filter → keyword → rank. Structured filtering runs on the
 * shared `@/lib/filter` engine over `OPP_FILTERS`; keyword search stays here (a
 * page/sidebar concern). `state` is the workbench store's filter slice — `q` plus
 * the four axes; unknown keys are ignored by the engine.
 */
export function filterOpps(
  state: FilterState,
  opps: Opp[] = OPPS,
  companiesById: Record<string, Company> = COMPANIES,
): ScoredOpp[] {
  const kw = typeof state.q === "string" ? state.q.trim() : "";
  // Opps and companies load from independent queries; skip any opp whose company
  // isn't in the map yet (loading race) or at all (orphan — company still in the
  // review queue / rejected). The card is entirely company-derived, so there's
  // nothing to render without it — it reappears once its company resolves.
  return selectByFilters(
    opps.filter((o) => companiesById[o.co]).map((o) => scored(o, companiesById)),
    OPP_FILTERS,
    state,
  )
    .filter((o) => !kw || (o.company + o.title + o.summary).includes(kw))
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
  /** 工商-ish facts for the reference-style grid — only present fields render. */
  size: string;
  city: string;
  founded: string;
  investors: string;
  parent?: string;
  /** Footer count-links. */
  peopleCount: number;
  jobsCount: number;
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
    industry: normalizeFacetValue(o.coData.industry),
    stage: normalizeFacetValue(o.coData.stage),
    meta: o.coData.size + " · " + o.coData.city,
    size: o.coData.size,
    city: o.coData.city,
    founded: o.coData.founded,
    investors: o.coData.investors,
    parent: o.coData.parent?.name,
    peopleCount: o.coData.people.length,
    jobsCount: o.jobs.length,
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
      "rounded-xl border bg-card px-5 py-[18px] shadow-sm",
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
