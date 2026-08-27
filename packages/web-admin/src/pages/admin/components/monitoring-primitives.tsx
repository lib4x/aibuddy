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

import type { ProcessMetrics } from "@aibuddy/common";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";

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

export function StatusPill({ severity, label }: { severity: Severity; label: string }) {
  const tone =
    severity === "crit"
      ? "bg-[var(--token-error)]/12 text-[var(--token-error-dark)] dark:text-[var(--token-error)]"
      : severity === "warn"
        ? "bg-[var(--token-warning)]/12 text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"
        : "bg-[var(--token-success)]/12 text-[var(--token-success-dark)] dark:text-[var(--token-success)]";
  return (
    <span className={`text-2xs inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium ${tone}`}>
      <span className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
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

/** Shared by every meter on the page — one scale, one visual language. */
const TICKS = `repeating-linear-gradient(90deg, transparent 0 ${CELL_PX}px, var(--background) ${CELL_PX}px ${CELL_PX + CELL_GAP_PX}px)`;

/**
 * A segmented fill meter.
 *
 * The ticks are a fixed-pitch SCALE cut out of the bar, not data: tying segment
 * count to the value made cell width depend on both the value and the viewport,
 * so the same reading rendered differently on different screens. Fixing the
 * pitch lets the count fall out of the available width and keeps the fill exact
 * rather than rounded to a whole cell.
 *
 * One component for queue utilisation and process heap alike — the two were
 * copies that had already drifted to different heights.
 */
export function TickBar({
  pct,
  fillClass = "bg-primary",
  dashed = false,
}: {
  /** 0-100. Clamped, so a caller passing a ratio over capacity cannot overflow. */
  pct: number;
  fillClass?: string;
  dashed?: boolean;
}) {
  return (
    <div
      className={`bg-background h-4 flex-1 overflow-hidden rounded border p-[2px] ${
        dashed ? "border-dashed" : "border-border"
      }`}
    >
      <div className="bg-muted-foreground/25 relative h-full w-full overflow-hidden rounded-[1px]">
        <div
          className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${fillClass}`}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
        <div className="absolute inset-0" style={{ backgroundImage: TICKS }} />
      </div>
    </div>
  );
}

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
    <div className="flex flex-1" role="img" aria-label={unserved ? "0 / 0 — no worker" : `${active} / ${capacity}`}>
      <TickBar pct={pct} />
    </div>
  );
}

export function BacklogSpill({ waiting }: { waiting: number }) {
  const { t } = useTranslation("admin");
  const backed = waiting > 0;

  // One element, two states. Two separate returns drifted apart: the idle case
  // was an outlined box and the backed-up case a tinted one with different font
  // weight, so the row's visual weight jumped as a queue filled and drained.
  return (
    <span
      className={`flex h-4 shrink-0 items-center gap-1 rounded border px-1.5 text-xs ${
        backed
          ? "border-[var(--token-warning)]/30 bg-[var(--token-warning)]/12 font-semibold text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"
          : "border-border text-muted-foreground/70"
      }`}
    >
      {backed ? (
        <>
          <span className="font-mono tabular-nums">{waiting}</span>
          {t("monitoring.queued", "queued")}
        </>
      ) : (
        t("monitoring.noBacklog", "No backlog")
      )}
    </span>
  );
}

/**
 * The container's shared ceiling, stated rather than drawn.
 *
 * `usedMb` must be RSS: the cgroup limit applies to resident memory, so summing
 * heapUsed would omit off-heap buffers and native pages and read comfortably
 * low right up to an OOM kill.
 *
 * Both processes are bounded by one cgroup limit, and the leftover is not spare
 * capacity — it has to cover non-heap RSS for both, supervisord, and whatever
 * the agent sandbox spawns, none of which --max-old-space-size bounds. An
 * earlier version drew this as a segmented bar, but sizing each segment by its
 * own heap limit meant the two fills were on different scales and could not be
 * compared; the per-process rows below do that job better.
 */
export function MemoryCeiling({
  ceilingMb,
  usedMb,
  allocatedMb,
}: {
  ceilingMb: number | null;
  usedMb: number;
  allocatedMb: number;
}) {
  const { t } = useTranslation("admin");
  const headroom = ceilingMb != null ? Math.max(0, ceilingMb - allocatedMb) : null;

  return (
    <div className="text-muted-foreground flex items-baseline gap-2 text-xs">
      <span>{t("monitoring.container", "Container")}</span>
      <span className="text-foreground font-mono font-medium tabular-nums">
        {(usedMb / 1024).toFixed(2)}
        <span className="text-muted-foreground font-normal">
          {" / "}
          {ceilingMb != null ? `${(ceilingMb / 1024).toFixed(2)} GB` : "—"}
        </span>
      </span>
      {headroom != null && (
        <span className="text-muted-foreground ml-auto font-mono tabular-nums">
          {t("monitoring.headroom", "Headroom")} {Math.round(headroom)} MB
        </span>
      )}
    </div>
  );
}

/**
 * One process: its heap against its own limit, plus its loop lag.
 *
 * Each row is a full-width bar scaled to that process's own ceiling, so "is this
 * one full" is answerable at a glance and the two are directly comparable —
 * which segments of a shared bar, sized by differing limits, were not.
 */
export function ProcessRow({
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
  const known = usedMb != null && limitMb != null && limitMb > 0;
  const severity = known ? severityFor(usedMb, limitMb) : "ok";
  const pct = known ? Math.min(100, (usedMb / limitMb) * 100) : 0;
  const lagHot = lagMaxMs != null && lagMaxMs >= 200;

  const fill =
    severity === "crit" ? "bg-[var(--token-error)]" : severity === "warn" ? "bg-[var(--token-warning)]" : "bg-primary";

  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2">
        {/* The label is a caption; the figure is what the row is for, so it
            carries the size and weight and the label steps back. */}
        <span className="text-muted-foreground w-14 shrink-0 text-xs">{label}</span>
        <span className="font-mono text-sm tabular-nums">
          {known ? (
            <>
              <span className={`font-medium ${severity === "ok" ? "" : SEVERITY_TEXT[severity]}`}>
                {Math.round(usedMb)}
              </span>
              <span className="text-muted-foreground text-xs">
                {" / "}
                {Math.round(limitMb)} MB
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </span>
        <span
          className={`ml-auto font-mono tabular-nums ${
            lagHot ? "font-medium text-[var(--token-warning)]" : "text-muted-foreground"
          }`}
        >
          {lagMaxMs != null
            ? `${t("monitoring.loopMax", "Loop max")} ${lagMaxMs}ms`
            : t("monitoring.noReport", "no report")}
        </span>
      </div>
      <div className="flex">
        <TickBar pct={pct} fillClass={fill} />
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
      className="hover:bg-muted/60 min-w-[130px] flex-1 rounded-lg px-3 py-1.5 text-left transition-colors"
    >
      <div className="text-muted-foreground/70 text-2xs mb-1 tracking-wider uppercase">{scope}</div>
      <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
        {title}
        {hot && (
          <span className="text-2xs rounded bg-[var(--token-error)]/12 px-1 py-px font-bold tracking-wide text-[var(--token-error-dark)] uppercase dark:text-[var(--token-error)]">
            {t("monitoring.bottleneck", "Bottleneck")}
          </span>
        )}
      </div>
      <div className={`text-lg font-semibold tabular-nums ${hot ? "text-[var(--token-error)]" : ""}`}>
        {value}
        {unit && <span className="text-muted-foreground ml-0.5 text-xs font-normal">{unit}</span>}
      </div>
      <div className="text-muted-foreground mt-0.5 text-xs">{note}</div>
    </button>
  );
}

export function FlowArrow() {
  return (
    <span
      className="text-border-strong text-muted-foreground/40 grid w-8 shrink-0 place-items-center"
      aria-hidden="true"
    >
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
      <div className="flex items-baseline gap-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="ml-auto h-3 w-14" />
      </div>
      <Skeleton className="mt-1.5 h-3 w-44" />
      <div className="mt-4 mb-3.5 flex gap-4">
        <div className="flex-1">
          <Skeleton className="mb-1.5 h-3 w-20" />
          <Skeleton className="h-5 w-12" />
        </div>
        <div className="flex-1">
          <Skeleton className="mb-1.5 h-3 w-20" />
          <Skeleton className="h-5 w-12" />
        </div>
      </div>
      <div className="mb-2 flex items-center gap-2">
        <Skeleton className="h-4 flex-1 rounded" />
        <Skeleton className="h-4 w-20 rounded" />
      </div>
      <Skeleton className="h-4 w-full" />
    </div>
  );
}

export function InstanceCardSkeleton() {
  return (
    <div className="card rounded-xl p-4">
      <div className="mb-3 flex items-center gap-2">
        <div className="flex-1">
          <Skeleton className="mb-1.5 h-4 w-36" />
          <Skeleton className="h-3 w-24" />
        </div>
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="mb-3 h-3.5 w-full" />
      <div className="flex flex-col gap-3 border-t pt-3">
        <div>
          <Skeleton className="mb-1.5 h-3.5 w-40" />
          <Skeleton className="h-4 w-full rounded" />
        </div>
        <div>
          <Skeleton className="mb-1.5 h-3.5 w-40" />
          <Skeleton className="h-4 w-full rounded" />
        </div>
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

  const cell = (label: string, value: string, hot: boolean, hotClass: string, badge?: string) => (
    <div className="flex-1">
      <div className="text-muted-foreground mb-0.5 text-xs">{label}</div>
      <div className="flex items-baseline gap-1.5">
        {/* The card's focal point: everything else is context for these two. */}
        <span
          className={`font-mono text-lg leading-none font-semibold tabular-nums ${
            hot ? hotClass : value === "—" ? "text-muted-foreground/50" : ""
          }`}
        >
          {value}
        </span>
        {hot && badge && (
          <span className="text-2xs rounded bg-[var(--token-error)]/12 px-1 py-px font-bold tracking-wide text-[var(--token-error-dark)] uppercase dark:text-[var(--token-error)]">
            {badge}
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex gap-4">
      {cell(
        t("monitoring.oldestWaiting", "Oldest waiting"),
        formatAge(oldestWaitingMs),
        waitHot,
        "text-[var(--token-warning)]",
      )}
      {cell(
        t("monitoring.oldestRunning", "Oldest running"),
        formatAge(oldestActiveMs),
        stuckHot,
        "text-[var(--token-error)]",
        t("monitoring.possiblyStuck", "stuck?"),
      )}
    </div>
  );
}

/** Direction of travel, shown only once enough samples exist to mean anything. */
export function TrendNote({ text, tone = "muted" }: { text: string; tone?: "muted" | "warn" }) {
  return (
    <span
      className={`text-xs tabular-nums ${tone === "warn" ? "text-[var(--token-warning)]" : "text-muted-foreground"}`}
    >
      {text}
    </span>
  );
}

/**
 * Deep runtime detail for one process, shown on demand.
 *
 * Behind a click because these answer "why" once something already looks wrong;
 * on the card they would bury the two figures that say whether anything IS
 * wrong. Each catches something the summary cannot:
 *
 *  - off-heap: --max-old-space-size does not bound Buffers or ArrayBuffers, so
 *    they count against the container limit while staying invisible to every
 *    heap figure. This server streams AI responses and takes uploads.
 *  - heapUsed vs heapTotal: GC pressure at low absolute usage.
 *  - handle types: a count cannot separate load from a leak; the breakdown can.
 *  - detached contexts: one of the few unambiguous leak signals V8 exposes.
 */
export function ProcessDetail({ label, metrics }: { label: string; metrics: ProcessMetrics }) {
  const { t } = useTranslation("admin");

  const handles = Object.entries(metrics.handleTypes)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 6);

  const rows: Array<{ k: string; v: string; hot?: boolean }> = [
    { k: t("monitoring.rss", "RSS"), v: `${Math.round(metrics.rssMb)} MB` },
    {
      k: t("monitoring.heapCommitted", "Heap committed"),
      v: `${Math.round(metrics.heapUsedMb)} / ${Math.round(metrics.heapTotalMb)} MB`,
    },
    {
      k: t("monitoring.offHeap", "Off-heap"),
      v: `${metrics.externalMb.toFixed(1)} MB (ArrayBuffer ${metrics.arrayBuffersMb.toFixed(1)})`,
    },
    { k: t("monitoring.cpu", "CPU"), v: metrics.cpuPercent != null ? `${metrics.cpuPercent}%` : "—" },
    { k: t("monitoring.handles", "Active handles"), v: String(metrics.activeResources) },
    {
      k: t("monitoring.detachedContexts", "Detached contexts"),
      v: String(metrics.detachedContexts),
      hot: metrics.detachedContexts > 0,
    },
  ];

  return (
    <div className="bg-muted/40 mt-2 rounded-lg p-3">
      <div className="text-muted-foreground mb-2 text-xs font-medium">{label}</div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
        {rows.map((r) => (
          <div key={r.k} className="flex items-baseline justify-between gap-2">
            <dt className="text-muted-foreground text-xs">{r.k}</dt>
            <dd className={`font-mono text-xs tabular-nums ${r.hot ? "font-medium text-[var(--token-warning)]" : ""}`}>
              {r.v}
            </dd>
          </div>
        ))}
      </dl>
      {handles.length > 0 && (
        <div className="mt-2.5 border-t pt-2">
          <div className="text-muted-foreground mb-1 text-xs">{t("monitoring.handlesByType", "Handles by type")}</div>
          <div className="flex flex-wrap gap-1.5">
            {handles.map(([kind, n]) => (
              <span key={kind} className="bg-background text-2xs rounded border px-1.5 py-0.5 font-mono">
                {kind} <span className="text-muted-foreground tabular-nums">{n}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Throughput sparkline from BullMQ's per-minute counters.
 *
 * Data arrives most-recent-first and excludes the minute in progress, so it is
 * reversed for drawing and the partial minute is appended as the last point —
 * otherwise the freshest activity, the part someone is usually watching, is the
 * one thing missing.
 */
export function ThroughputSpark({
  perMin,
  currentMinute,
  failuresPerMin,
}: {
  perMin: number[];
  currentMinute: number;
  failuresPerMin: number[];
}) {
  const { t } = useTranslation("admin");
  // BullMQ appends most-recent-first and never includes the running minute, so
  // reverse for drawing and put the partial minute last.
  const series = [...perMin].reverse().concat(currentMinute);
  const failures = [...failuresPerMin].reverse();
  const current = series[series.length - 1];

  // The VALUE is always shown. An idle queue legitimately has no history —
  // BullMQ writes a bucket only when a job finishes — and hiding the number
  // behind "collecting…" made idle indistinguishable from broken, which is
  // exactly the confusion it caused. Only the line waits for enough points to
  // mean something.
  const enoughForLine = series.length >= 3;

  const W = 96;
  const H = 22;
  const max = Math.max(...series, 1);
  const x = (i: number) => (i / (series.length - 1)) * W;
  const y = (v: number) => H - 1 - (v / max) * (H - 2);
  const line = series.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const hadFailures = failures.some((n) => n > 0);

  return (
    <span className="inline-flex items-center gap-1.5">
      {enoughForLine ? (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="block">
          <polygon points={`${line} ${W},${H} 0,${H}`} className="fill-muted-foreground/10" />
          <polyline
            points={line}
            fill="none"
            strokeWidth="1.4"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            className={hadFailures ? "stroke-[var(--token-warning)]" : "stroke-muted-foreground"}
          />
        </svg>
      ) : (
        // Placeholder of the same width so the footer does not reflow once
        // history arrives.
        <span style={{ width: W, height: H }} aria-hidden="true" />
      )}
      {/* Labelled: a bare "0/min" next to "12 / 50 running" reads as another
          capacity figure. It is throughput — jobs finished in the last minute. */}
      <span className="text-muted-foreground text-xs whitespace-nowrap">
        {t("monitoring.throughput", "Throughput")}{" "}
        <span className="text-foreground font-mono font-medium tabular-nums">{current}</span>
        {t("monitoring.perMinSuffix", "/min")}
      </span>
    </span>
  );
}
