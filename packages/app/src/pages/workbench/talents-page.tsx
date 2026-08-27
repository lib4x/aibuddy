import { useMemo, useState } from "react";
import { Briefcase, GraduationCap, LayoutGrid, List, Search, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CandidateListItem, CandidateSource, Gender, IntentLevel, SalaryRange } from "@aibuddy/common";

import {
  facetCounts,
  initialFilterState,
  selectByFilters,
  type EnumFilterDef,
  type FilterDef,
  type FilterState,
  type FilterValue,
} from "@/lib/filter";
import { candidateAvatar } from "@/lib/candidate-avatar";
import { durationLabel } from "@/lib/period";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { FilterRail } from "@/components/filter/filter-rail";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";
import { useTalents } from "@/hooks/queries/use-workbench";

import { WorkbenchHeader } from "./components/workbench-header";

type ViewMode = "grid" | "list";
const INTENT_KEYS = ["all", "high", "medium", "low"] as const;

/** Intent tint for the small pill on cards/rows. */
const INTENT_TONE: Record<IntentLevel, string> = {
  high: "text-success bg-success/10",
  medium: "text-primary bg-primary/10",
  low: "text-muted-foreground bg-muted",
};
/** Avatar ring, keyed to mobility intent — the primary scan signal. */
const INTENT_RING: Record<IntentLevel, string> = {
  high: "ring-success/25",
  medium: "ring-primary/20",
  low: "ring-border",
};
const INTENT_DOT: Record<IntentLevel, string> = {
  high: "bg-success",
  medium: "bg-primary",
  low: "bg-muted-foreground/50",
};
/** Source tag dot color. */
const SOURCE_DOT: Record<CandidateSource, string> = {
  pool: "bg-muted-foreground/50",
  signal: "bg-success",
  imported: "bg-primary",
  self: "bg-warning",
};

/** Candidate avatar — illustrated default image with an intent-colored ring. */
function CandidateAvatar({
  id,
  gender,
  intent,
  className,
}: {
  id: string;
  gender?: Gender;
  intent: IntentLevel;
  className?: string;
}) {
  return (
    <img
      src={candidateAvatar(gender, id)}
      alt=""
      className={cn("bg-muted shrink-0 rounded-full object-cover ring-2", INTENT_RING[intent], className)}
    />
  );
}

/** The talent-pool filter set, declared as data — the engine derives predicate + counts + UI. */
const INTENT_DEF: EnumFilterDef<CandidateListItem> = {
  kind: "enum",
  id: "intent",
  labelKey: "talents.filter.intent",
  get: (c) => c.intent,
  allLabelKey: "talents.intentLabel.all",
  source: [
    { id: "high", labelKey: "talents.intentLabel.high" },
    { id: "medium", labelKey: "talents.intentLabel.medium" },
    { id: "low", labelKey: "talents.intentLabel.low" },
  ],
};

const TALENT_FILTERS: FilterDef<CandidateListItem>[] = [
  INTENT_DEF,
  {
    kind: "enum",
    id: "func",
    labelKey: "talents.filter.func",
    get: (c) => c.func,
    source: "data",
    allLabelKey: "talents.func.all",
    render: "list",
  },
  {
    kind: "enum",
    id: "city",
    labelKey: "talents.filter.city",
    get: (c) => c.city,
    source: "data",
    allLabelKey: "talents.city.all",
    render: "chips",
  },
  {
    kind: "range",
    id: "years",
    labelKey: "talents.filter.years",
    get: (c) => c.years,
    allLabelKey: "talents.yb.all",
    buckets: [
      { id: "y35", labelKey: "talents.yb.y35", test: (y) => y >= 3 && y <= 5 },
      { id: "y510", labelKey: "talents.yb.y510", test: (y) => y > 5 && y <= 10 },
      { id: "y10p", labelKey: "talents.yb.y10p", test: (y) => y > 10 },
    ],
  },
  {
    kind: "range",
    id: "salary",
    labelKey: "talents.filter.salary",
    get: (c) => c.expectedSalary?.max,
    allLabelKey: "talents.sb.all",
    // Bucket by the expected-pay ceiling (万/年).
    buckets: [
      { id: "le60", labelKey: "talents.sb.le60", test: (n) => n <= 60 },
      { id: "m60", labelKey: "talents.sb.m60", test: (n) => n > 60 && n <= 100 },
      { id: "m100", labelKey: "talents.sb.m100", test: (n) => n > 100 && n <= 150 },
      { id: "m150", labelKey: "talents.sb.m150", test: (n) => n > 150 },
    ],
  },
  {
    kind: "enum",
    id: "source",
    labelKey: "talents.filter.source",
    get: (c) => c.source,
    render: "list",
    source: [
      { id: "pool", labelKey: "talents.src.pool" },
      { id: "signal", labelKey: "talents.src.signal" },
      { id: "imported", labelKey: "talents.src.imported" },
      { id: "self", labelKey: "talents.src.self" },
    ],
  },
];
/** Rail shows every axis except intent, which rides in the toolbar as a segmented control. */
const RAIL_DEFS = TALENT_FILTERS.filter((d) => d.id !== "intent");

/** Search narrows the universe the structured filters + facet counts operate over. */
function searchMatch(c: CandidateListItem, kw: string): boolean {
  return [c.name, c.headline, c.currentCompany, c.func, ...c.tags].join(" ").toLowerCase().includes(kw);
}

/** 工作台 · 人才库 —— 真实候选人库(CandidateListItem)，简历时间线卡片/表格双视图。 */
export function TalentsPage() {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const { data: talents, isLoading } = useTalents();
  const [view, setView] = useState<ViewMode>("grid");
  const [q, setQ] = useState("");
  const [state, setState] = useState<FilterState>(() => initialFilterState(TALENT_FILTERS));
  const onChange = (id: string, value: FilterValue) => setState((p) => ({ ...p, [id]: value }));

  const all = talents ?? [];
  const base = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return kw ? all.filter((c) => searchMatch(c, kw)) : all;
  }, [all, q]);
  const list = useMemo(() => selectByFilters(base, TALENT_FILTERS, state), [base, state]);
  const intentFacet = useMemo(() => facetCounts(INTENT_DEF, TALENT_FILTERS, state, base), [base, state]);
  const intent = typeof state.intent === "string" ? state.intent : "all";

  const kpi = useMemo(() => {
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    return {
      total: all.length,
      active: all.filter((c) => c.intent === "high").length,
      ready: all.filter((c) => c.status === "ready").length,
      newWeek: all.filter((c) => Date.parse(c.createdAt) >= weekAgo).length,
    };
  }, [all]);

  const open = (id: string) => navigate(`/workbench/talents/${id}`);

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("nav.talents") }]} />
      <ScrollArea className="h-full w-full">
        <div className="px-6 pt-6 pb-16">
          {/* KPI band */}
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiTile dot="bg-foreground" label={t("talents.stats.total")} value={kpi.total} loading={isLoading} />
            <KpiTile dot="bg-success" label={t("talents.stats.active")} value={kpi.active} loading={isLoading} />
            <KpiTile dot="bg-primary" label={t("talents.stats.ready")} value={kpi.ready} loading={isLoading} />
            <KpiTile dot="bg-warning" label={t("talents.stats.newWeek")} value={kpi.newWeek} loading={isLoading} />
          </div>

          <div className="flex items-start gap-5">
            <FilterRail
              defs={RAIL_DEFS}
              allDefs={TALENT_FILTERS}
              state={state}
              items={base}
              onChange={onChange}
              t={t}
              className="sticky top-0 hidden w-56 shrink-0 self-start lg:block"
            />

            {/* results */}
            <div className="min-w-0 flex-1">
              {/* toolbar */}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="border-border bg-card focus-within:border-ring focus-within:ring-ring/30 flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-md border px-3 focus-within:ring-2">
                  <Search className="text-muted-foreground size-4 shrink-0" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder={t("talents.search")}
                    className="text-foreground w-full bg-transparent text-sm outline-none"
                  />
                </div>

                <div className="bg-muted flex items-center gap-0.5 rounded-full p-[3px]">
                  {INTENT_KEYS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => onChange("intent", k)}
                      className={cn(
                        "flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs whitespace-nowrap transition-colors",
                        intent === k ? "bg-card text-foreground font-medium shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      {k !== "all" ? <span className={cn("size-1.5 rounded-full", INTENT_DOT[k])} /> : null}
                      <span>{t(`talents.intentLabel.${k}`)}</span>
                      <span className="text-2xs font-mono tabular-nums opacity-60">
                        {k === "all" ? intentFacet.total : (intentFacet.byOption.get(k) ?? 0)}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="border-border divide-border flex divide-x overflow-hidden rounded-md border">
                  {(
                    [
                      ["grid", LayoutGrid],
                      ["list", List],
                    ] as const
                  ).map(([mode, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      title={t(`talents.viewMode.${mode}`)}
                      onClick={() => setView(mode)}
                      className={cn(
                        "grid size-9 cursor-pointer place-items-center transition-colors",
                        view === mode
                          ? "bg-muted text-foreground"
                          : "bg-card text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                    </button>
                  ))}
                </div>
              </div>

              {isLoading ? (
                <div className={view === "grid" ? "flex flex-col gap-3" : "flex flex-col gap-2"}>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <Skeleton key={i} className={view === "grid" ? "h-40 rounded-xl" : "h-14 rounded-lg"} />
                  ))}
                </div>
              ) : list.length === 0 ? (
                <div className="bg-card border-border text-muted-foreground rounded-xl border border-dashed p-12 text-center text-sm">
                  {t("talents.empty")}
                </div>
              ) : view === "grid" ? (
                <div className="flex flex-col gap-3">
                  {list.map((c) => (
                    <TalentCard key={c.id} c={c} onOpen={() => open(c.id)} />
                  ))}
                </div>
              ) : (
                <TalentTable list={list} onOpen={open} />
              )}
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

// ── KPI ────────────────────────────────────────────────────────────────────

function KpiTile({ dot, label, value, loading }: { dot: string; label: string; value: number; loading: boolean }) {
  return (
    <div className="bg-card border-border rounded-xl border p-4">
      <div className="text-muted-foreground mb-1.5 flex items-center gap-2 text-xs">
        <span className={cn("size-2 rounded-full", dot)} />
        {label}
      </div>
      {loading ? (
        <Skeleton className="h-8 w-14 rounded-md" />
      ) : (
        <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      )}
    </div>
  );
}

// ── Grid card ───────────────────────────────────────────────────────────────


/** One résumé-timeline row on a card: an experience or education entry. */
interface TimelineRow {
  key: string;
  /** Shown only on the first row of each section (work / education); a dot otherwise. */
  icon: LucideIcon | null;
  period: string;
  text: string;
}

function TalentCard({ c, onOpen }: { c: CandidateListItem; onOpen: () => void }) {
  const { t, i18n } = useTranslation("workbench");

  const degree = c.educationPreview[0]?.degree;
  const meta = [
    t("talents.yearsExp", { years: c.years }),
    degree,
    c.city,
    c.expectedSalary ? `${t("talents.pay.expected")} ${payLabel(c.expectedSalary, t)}` : undefined,
  ].filter((x): x is string => Boolean(x));

  // Experience (top 2) then education (top 1); the icon marks the first row of each section.
  const timeline: TimelineRow[] = [
    ...c.experiencePreview.map((e, i) => ({
      key: `e${i}`,
      icon: i === 0 ? Briefcase : null,
      period: e.period,
      text: [e.company, e.title].filter(Boolean).join(" · "),
    })),
    ...c.educationPreview.map((e, i) => ({
      key: `d${i}`,
      icon: i === 0 ? GraduationCap : null,
      period: e.year,
      text: [e.school, e.degree].filter(Boolean).join(" · "),
    })),
  ].filter((r) => r.text.length > 0);

  const updated = t("talents.updatedAgo", { ago: formatRelativeTime(Date.parse(c.updatedAt), i18n.language) });
  const fallbackNote = c.jobSearchStatus ?? c.highlights[0] ?? c.summary;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group bg-card border-border hover:border-primary/40 flex w-full cursor-pointer gap-4 rounded-xl border p-4 text-left shadow-sm transition-colors hover:shadow-md"
    >
      <CandidateAvatar id={c.id} gender={c.gender} intent={c.intent} className="size-12" />

      {/* right: identity + résumé timeline + touches */}
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-base font-semibold">{c.name}</span>
              <span
                className={cn(
                  "text-2xs flex items-center gap-1 rounded-full px-2 py-0.5 font-medium",
                  INTENT_TONE[c.intent],
                )}
              >
                <span className={cn("size-1.5 rounded-full", INTENT_DOT[c.intent])} />
                {t(`talents.intentLabel.${c.intent}`)}
              </span>
            </div>
            <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 text-xs">
              {meta.map((m, i) => (
                <span key={i} className="flex items-center gap-2">
                  {i > 0 ? <span className="text-border">│</span> : null}
                  {m}
                </span>
              ))}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="bg-muted text-muted-foreground text-2xs flex items-center gap-1.5 rounded-full px-2 py-0.5">
              <span className={cn("size-1.5 rounded-full", SOURCE_DOT[c.source])} />
              {t(`talents.src.${c.source}`)}
            </span>
            <span className="text-muted-foreground/70 text-xs whitespace-nowrap">{updated}</span>
          </div>
        </div>

        {timeline.length > 0 ? (
          <div className="relative mt-3">
            {/* Connector pinned to the marker column's center (size-6 → 12px), so dots/icons sit on it. */}
            <span className="bg-border absolute top-3 bottom-3 left-3 w-px -translate-x-1/2" aria-hidden />
            <div className="space-y-1.5">
              {timeline.map((row) => {
                const dur = durationLabel(row.period, t);
                return (
                  <div key={row.key} className="relative flex items-center gap-3">
                    <span className="bg-card relative z-10 flex size-6 shrink-0 items-center justify-center">
                      {row.icon ? (
                        <row.icon className="text-muted-foreground/70 size-4" />
                      ) : (
                        <span className="bg-border size-1.5 rounded-full" />
                      )}
                    </span>
                    <div className="flex min-w-0 flex-1 items-baseline gap-x-3 max-sm:flex-col max-sm:gap-y-0">
                      {row.period ? (
                        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                          {row.period}
                          {dur ? <span className="text-muted-foreground/60"> ({dur})</span> : null}
                        </span>
                      ) : null}
                      <span className="text-foreground/90 truncate text-sm">{row.text}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : fallbackNote ? (
          <div className="text-muted-foreground mt-2.5 line-clamp-2 text-xs">{fallbackNote}</div>
        ) : null}

        {c.touchCount > 0 && c.latestTouch ? (
          <div className="border-border/60 text-muted-foreground mt-3 flex items-center gap-2 border-t pt-2.5 text-xs">
            <span className="bg-muted-foreground/40 size-1.5 shrink-0 rounded-full" />
            <span className="shrink-0 tabular-nums">{c.latestTouch.date}</span>
            <span className="truncate">{c.latestTouch.summary}</span>
            {c.latestTouch.consultant ? <span className="shrink-0">· {c.latestTouch.consultant}</span> : null}
            <span className="ml-auto shrink-0">{t("talents.touchCount", { count: c.touchCount })}</span>
          </div>
        ) : null}
      </div>
    </button>
  );
}

// ── List / table view ───────────────────────────────────────────────────────

function TalentTable({ list, onOpen }: { list: CandidateListItem[]; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation("workbench");
  const cols = ["name", "intent", "func", "city", "years", "expect", "market", "updated"] as const;
  return (
    <div className="bg-card border-border overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[860px] border-collapse text-sm">
        <thead>
          <tr className="border-border/60 text-muted-foreground border-b text-left text-xs">
            {cols.map((c) => (
              <th key={c} className={cn("px-4 py-2.5 font-medium", c === "market" && "w-40")}>
                {t(`talents.col.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((c) => (
            <tr
              key={c.id}
              onClick={() => onOpen(c.id)}
              className="border-border/40 hover:bg-muted/40 cursor-pointer border-b last:border-b-0"
            >
              <td className="px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <CandidateAvatar id={c.id} gender={c.gender} intent={c.intent} className="size-8" />
                  <div className="min-w-0">
                    <div className="truncate font-medium">{c.name}</div>
                    <div className="text-muted-foreground truncate text-xs">
                      {[c.headline, c.currentCompany].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-4 py-3">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
                    INTENT_TONE[c.intent],
                  )}
                >
                  <span className={cn("size-1.5 rounded-full", INTENT_DOT[c.intent])} />
                  {t(`talents.intentLabel.${c.intent}`)}
                </span>
              </td>
              <td className="text-muted-foreground px-4 py-3">{c.func}</td>
              <td className="text-muted-foreground px-4 py-3">{c.city}</td>
              <td className="text-muted-foreground px-4 py-3 tabular-nums">{t("talents.years", { years: c.years })}</td>
              <td className="px-4 py-3 tabular-nums">{payLabel(c.expectedSalary, t)}</td>
              <td className="px-4 py-3">
                {typeof c.marketPct === "number" ? (
                  <div className="flex items-center gap-2">
                    <div className="bg-muted h-1.5 w-20 overflow-hidden rounded-full">
                      <div
                        className="bg-primary/70 h-full rounded-full"
                        style={{ width: `${Math.min(100, Math.max(0, c.marketPct))}%` }}
                      />
                    </div>
                    <span className="text-muted-foreground font-mono text-xs tabular-nums">{c.marketPct}</span>
                  </div>
                ) : (
                  <span className="text-muted-foreground/50">—</span>
                )}
              </td>
              <td className="text-muted-foreground px-4 py-3 text-xs tabular-nums">
                {new Date(c.updatedAt).toLocaleDateString(i18n.language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function payLabel(range: SalaryRange | undefined, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (!range) return t("talents.pay.tbd");
  return t("company.jobs.salary", { min: range.min, max: range.max });
}
