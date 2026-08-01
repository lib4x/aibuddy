/**
 * Shared visual primitives for the service-monitor page.
 *
 * Pulled out because each one encodes a judgement the page depends on, and
 * inlining them would scatter that judgement across sections:
 *  - a queue's shape is capacity + spill-over, not two unrelated numbers
 *  - a heap number is meaningless without the ceiling it is approaching
 *  - "no data" is a third state, not a zero
 */
import { useTranslation } from "react-i18next";

import { Skeleton } from "@/components/ui/skeleton";

/** Warn / crit thresholds as a fraction of the limit, shared by every gauge. */
const WARN_AT = 0.75;
const CRIT_AT = 0.85;

export type Severity = "ok" | "warn" | "crit";

export function severityFor(used: number, limit: number): Severity {
  if (limit <= 0) return "ok";
  const ratio = used / limit;
  if (ratio >= CRIT_AT) return "crit";
  if (ratio >= WARN_AT) return "warn";
  return "ok";
}

const SEVERITY_TEXT: Record<Severity, string> = {
  ok: "text-[var(--token-success)]",
  warn: "text-[var(--token-warning)]",
  crit: "text-[var(--token-error)]",
};

const SEVERITY_BAR: Record<Severity, string> = {
  ok: "bg-[var(--token-success)]",
  warn: "bg-[var(--token-warning)]",
  crit: "bg-[var(--token-error)]",
};

export function StatusPill({ severity, label }: { severity: Severity; label: string }) {
  const tone =
    severity === "crit"
      ? "bg-[var(--token-error-light)] text-[var(--token-error)]"
      : severity === "warn"
        ? "bg-[var(--token-warning-light)] text-[var(--token-warning)]"
        : "bg-[var(--token-success-light)] text-[var(--token-success)]";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-2xs font-medium ${tone}`}>
      <span className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

/**
 * A used/limit gauge. The limit is always rendered, because "941 MB" only means
 * something next to the 1024 it is about to hit.
 */
export function Gauge({
  label,
  used,
  limit,
  unit = "MB",
}: {
  label: string;
  used: number | null;
  limit: number | null;
  unit?: string;
}) {
  const { t } = useTranslation("admin");
  const known = used != null && limit != null && limit > 0;
  const severity = known ? severityFor(used, limit) : "ok";
  const pct = known ? Math.min(100, (used / limit) * 100) : 0;

  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground text-2xs">{label}</span>
        <span className="font-mono text-xs tabular-nums">
          {known ? (
            <>
              <span className={severity === "ok" ? "" : SEVERITY_TEXT[severity]}>{Math.round(used)}</span>
              <span className="text-muted-foreground">
                {" / "}
                {Math.round(limit)} {unit}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">{t("monitoring.noData", "—")}</span>
          )}
        </span>
      </div>
      <div className="bg-muted h-1.5 overflow-hidden rounded-full">
        <div className={`h-full rounded-full ${SEVERITY_BAR[severity]}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * A queue's utilisation, drawn as a segmented meter with the backlog beside it.
 *
 * The segments are a SCALE, not data. Earlier versions derived the cell count
 * from capacity, which made cell width a function of capacity AND viewport — the
 * same config rendered 137px blocks on a wide screen and 20px slivers on a
 * narrow one, and "one cell = N slots" broke anyway the moment small queues
 * needed a minimum cell count to stop looking like a solid bar.
 *
 * So the pitch is fixed and the count falls out of the available width. The bar
 * reads as a proportion — which is all it is for — and the exact figures are
 * printed underneath. Rendering as fill + tick overlay rather than per-cell divs
 * also makes the fill exact instead of rounded to the nearest cell.
 */
const CELL_PX = 8;
const CELL_GAP_PX = 2;

export function CapacityLanes({
  active,
  capacity,
  concurrencyPerWorker,
}: {
  active: number;
  capacity: number;
  concurrencyPerWorker: number;
}) {
  // capacity is perWorker x reporting workers, so 0 means nothing is consuming
  // the queue — a real state, and worse than idle. The meter still renders (an
  // empty box reads as "no data"); the label underneath carries the distinction.
  const unserved = capacity <= 0;
  // Nothing to draw only when there is no capacity anywhere — not even configured.
  if (unserved && concurrencyPerWorker <= 0) return null;

  const pct = unserved ? 0 : Math.min(100, (active / capacity) * 100);

  return (
    <div
      className="bg-background border-border h-[22px] flex-1 overflow-hidden rounded-md border p-[3px]"
      role="img"
      aria-label={unserved ? "0 / 0 — no worker" : `${active} / ${capacity}`}
    >
      <div className="bg-muted-foreground/25 relative h-full w-full overflow-hidden rounded-[2px]">
        <div className="bg-primary absolute inset-y-0 left-0" style={{ width: `${pct}%` }} />
        {/* Ticks are cut out of the bar in the container's own colour, so the
            gaps read as separations rather than as another value. */}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `repeating-linear-gradient(90deg, transparent 0 ${CELL_PX}px, var(--background) ${CELL_PX}px ${CELL_PX + CELL_GAP_PX}px)`,
          }}
        />
      </div>
    </div>
  );
}

export function BacklogSpill({ waiting }: { waiting: number }) {
  const { t } = useTranslation("admin");
  if (waiting <= 0) {
    return (
      <span className="border-border text-muted-foreground flex h-[22px] shrink-0 items-center rounded-md border px-2 text-2xs">
        {t("monitoring.noBacklog", "No backlog")}
      </span>
    );
  }
  return (
    <span className="flex h-[22px] shrink-0 items-center gap-1 rounded-md border border-[var(--token-warning)]/35 bg-[var(--token-warning-light)] px-2 text-2xs font-semibold text-[var(--token-warning)]">
      <span className="font-mono tabular-nums">{waiting}</span>
      {t("monitoring.queued", "queued")}
    </span>
  );
}

/**
 * The container's memory budget as one bar: each process's heap allocation sized
 * proportionally, filled by what it actually uses, with the leftover drawn as a
 * hatched remainder.
 *
 * This is the page's most load-bearing visual because it shows the constraint the
 * OOM killer actually enforces. Two separate heap gauges cannot: they hide that
 * the processes share one ceiling, and that the remainder is not free space — it
 * has to cover both processes' non-heap RSS plus anything the agent sandbox
 * spawns, none of which --max-old-space-size bounds.
 */
export function MemoryBudget({
  containerLimitMb,
  segments,
}: {
  containerLimitMb: number | null;
  segments: Array<{ label: string; limitMb: number; usedMb: number }>;
}) {
  const { t } = useTranslation("admin");
  const allocated = segments.reduce((sum, s) => sum + s.limitMb, 0);
  const totalUsed = segments.reduce((sum, s) => sum + s.usedMb, 0);
  // Without a cgroup limit there is no headroom to draw — show the allocations alone.
  const total = containerLimitMb ?? allocated;
  const headroom = Math.max(0, total - allocated);

  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-1.5 text-2xs">
        <span className="font-mono text-xs font-semibold tabular-nums">{(totalUsed / 1024).toFixed(2)}</span>
        <span className="text-muted-foreground">
          / {(total / 1024).toFixed(2)} GB
          {containerLimitMb == null && ` ${t("monitoring.allocatedOnly", "(heap allocation — no container limit)")}`}
        </span>
      </div>
      <div className="bg-muted flex h-5 gap-0.5 overflow-hidden rounded">
        {segments.map((seg, i) => {
          const over = severityFor(seg.usedMb, seg.limitMb) === "crit";
          return (
            <div key={seg.label} className="bg-muted relative overflow-hidden" style={{ flex: seg.limitMb }}>
              {/* Two shades of one hue, not two hues: the segments are the same
                  kind of thing and must stay distinguishable without competing
                  with the semantic colours reserved for trouble. */}
              <div
                className={`absolute inset-y-0 left-0 ${
                  over ? "bg-[var(--token-error)]" : i === 0 ? "bg-primary" : "bg-primary/55"
                }`}
                style={{ width: `${Math.min(100, (seg.usedMb / seg.limitMb) * 100)}%` }}
              />
              <span className="relative z-10 pl-1.5 text-[10px] leading-5 font-medium whitespace-nowrap text-white/90 drop-shadow-[0_0_2px_rgba(0,0,0,.45)]">
                {seg.label}
              </span>
            </div>
          );
        })}
        {headroom > 0 && (
          <div
            className="text-muted-foreground bg-muted/60 flex items-center pl-1.5 text-[10px] whitespace-nowrap"
            style={{
              flex: headroom,
              backgroundImage:
                "repeating-linear-gradient(135deg, transparent, transparent 4px, rgba(127,127,127,.18) 4px, rgba(127,127,127,.18) 8px)",
            }}
          >
            {t("monitoring.headroom", "Headroom")}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One hop in the request path. Laid out before any metric grid so a reader sees
 * WHERE the system is stuck before reading a single number.
 */
export function FlowNode({
  scope,
  title,
  value,
  unit,
  note,
  hot,
  onClick,
}: {
  scope: string;
  title: string;
  value: string;
  unit?: string;
  note: string;
  hot?: boolean;
  onClick?: () => void;
}) {
  const { t } = useTranslation("admin");
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-muted/60 min-w-[130px] flex-1 rounded-lg px-3.5 py-1 text-left transition-colors"
    >
      <div className="text-muted-foreground/70 mb-1 text-[10px] tracking-wider uppercase">{scope}</div>
      <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold">
        {title}
        {hot && (
          <span className="rounded bg-[var(--token-error-light)] px-1 py-px text-[9px] font-bold tracking-wide text-[var(--token-error)] uppercase">
            {t("monitoring.bottleneck", "Bottleneck")}
          </span>
        )}
      </div>
      <div className={`text-lg font-semibold tabular-nums ${hot ? "text-[var(--token-error)]" : ""}`}>
        {value}
        {unit && <span className="text-muted-foreground ml-0.5 text-[11px] font-normal">{unit}</span>}
      </div>
      <div className="text-muted-foreground mt-0.5 text-[11px]">{note}</div>
    </button>
  );
}

export function FlowArrow() {
  return (
    <span className="text-border-strong text-muted-foreground/40 grid w-8 shrink-0 place-items-center" aria-hidden="true">
      <svg width="18" height="10" viewBox="0 0 18 10">
        <path d="M0 5h14M11 1.5 14.5 5 11 8.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    </span>
  );
}

/**
 * Placeholders that occupy the SAME box as the real cards.
 *
 * Matching the height is the whole point — a skeleton of a different size still
 * makes the page jump when data lands, which is the flicker it was meant to
 * prevent. Keep these in step with the cards they stand in for.
 */
export function QueueCardSkeleton() {
  return (
    <div className="card rounded-xl p-4">
      <div className="mb-3 flex items-baseline gap-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="ml-auto h-3 w-12" />
      </div>
      <div className="mb-3 flex items-center gap-2">
        <Skeleton className="h-[22px] flex-1" />
        <Skeleton className="h-[22px] w-20" />
      </div>
      <div className="flex items-center gap-3">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="ml-auto h-4 w-16" />
      </div>
    </div>
  );
}

export function InstanceCardSkeleton() {
  return (
    <div className="card rounded-xl p-4">
      <div className="mb-3 flex items-center gap-2">
        <div className="flex-1">
          <Skeleton className="mb-1 h-4 w-32" />
          <Skeleton className="h-3 w-20" />
        </div>
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="mb-1.5 h-3 w-24" />
      <Skeleton className="mb-3 h-5 w-full rounded" />
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 border-t pt-2.5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  );
}

/** The verdict + flow strip, so the page's top half does not pop in either. */
export function MonitoringHeaderSkeleton() {
  return (
    <>
      <div className="mb-7 flex items-start gap-3.5">
        <Skeleton className="size-8 rounded-lg" />
        <div>
          <Skeleton className="mb-1.5 h-5 w-48" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
      <div className="mb-8">
        <Skeleton className="mb-3 h-4 w-28" />
        <Skeleton className="h-[86px] w-full rounded-lg" />
      </div>
    </>
  );
}


/**
 * One process's numbers in the instance card's bottom row.
 *
 * Plain figures, no progress bar: the memory budget above already encodes the
 * proportion, and repeating it as a second bar reads as two different facts.
 */
export function ProcessStat({
  label,
  usedMb,
  limitMb,
  lagMaxMs,
}: {
  label: string;
  usedMb: number | null;
  limitMb: number | null;
  lagMaxMs: number | null;
}) {
  const { t } = useTranslation("admin");
  const known = usedMb != null && limitMb != null;
  const severity = known ? severityFor(usedMb, limitMb) : "ok";
  // Only flag lag once it is unmistakably synchronous work rather than sampling
  // noise — a healthy loop sits at the histogram's ~20ms resolution.
  const lagHot = lagMaxMs != null && lagMaxMs >= 200;

  return (
    <div className="border-t pt-2.5">
      <div className="text-muted-foreground mb-1 text-2xs">{label}</div>
      <div className="font-mono text-[13px] font-medium tabular-nums">
        {known ? (
          <>
            <span className={severity === "ok" ? "" : SEVERITY_TEXT[severity]}>{Math.round(usedMb)}</span>
            <span className="text-muted-foreground text-[11px] font-normal"> / {Math.round(limitMb)}</span>
          </>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </div>
      <div className={`mt-0.5 font-mono text-2xs tabular-nums ${lagHot ? "font-medium text-[var(--token-warning)]" : "text-muted-foreground"}`}>
        {lagMaxMs != null ? `${t("monitoring.loopMax", "Loop max")} ${lagMaxMs}ms` : t("monitoring.noReport", "no report")}
      </div>
    </div>
  );
}

/** Compact duration for ages that span seconds to hours. */
export function formatAge(ms: number | null): string {
  if (ms == null) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/**
 * The two ages that decide whether a queue is healthy.
 *
 * Waiting age is what a user is actually experiencing. Active age is the only
 * thing separating "slots full of work" from "slots full of stuck work" — a
 * distinction utilisation cannot make, and the likely failure mode for
 * long-running agent jobs.
 *
 * Thresholds are per-queue because the same age means different things: a
 * minute of queueing is fine for indexing and bad for credits.
 */
export function QueueAges({
  oldestWaitingMs,
  oldestActiveMs,
  waitWarnMs,
  stuckWarnMs,
}: {
  oldestWaitingMs: number | null;
  oldestActiveMs: number | null;
  waitWarnMs: number;
  stuckWarnMs: number;
}) {
  const { t } = useTranslation("admin");
  const waitHot = oldestWaitingMs != null && oldestWaitingMs >= waitWarnMs;
  const stuckHot = oldestActiveMs != null && oldestActiveMs >= stuckWarnMs;

  return (
    <div className="grid grid-cols-2 gap-x-4">
      <div>
        <div className="text-muted-foreground text-2xs">{t("monitoring.oldestWaiting", "Oldest waiting")}</div>
        <div
          className={`font-mono text-[15px] font-medium tabular-nums ${
            waitHot ? "text-[var(--token-warning)]" : oldestWaitingMs == null ? "text-muted-foreground" : ""
          }`}
        >
          {formatAge(oldestWaitingMs)}
        </div>
      </div>
      <div>
        <div className="text-muted-foreground text-2xs">{t("monitoring.oldestRunning", "Oldest running")}</div>
        <div
          className={`font-mono text-[15px] font-medium tabular-nums ${
            stuckHot ? "text-[var(--token-error)]" : oldestActiveMs == null ? "text-muted-foreground" : ""
          }`}
        >
          {formatAge(oldestActiveMs)}
          {stuckHot && (
            <span className="ml-1.5 rounded bg-[var(--token-error-light)] px-1 py-px text-[9px] font-bold tracking-wide text-[var(--token-error)] uppercase">
              {t("monitoring.possiblyStuck", "stuck?")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Direction of travel, shown only once enough samples exist to mean anything. */
export function TrendNote({ text, tone = "muted" }: { text: string; tone?: "muted" | "warn" }) {
  return (
    <span className={`text-2xs tabular-nums ${tone === "warn" ? "text-[var(--token-warning)]" : "text-muted-foreground"}`}>
      {text}
    </span>
  );
}
