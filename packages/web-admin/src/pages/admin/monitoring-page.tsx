/**
 * Admin → 服务监控.
 *
 * Ordered by urgency rather than by data type: a one-line verdict, then only
 * what needs attention, then the cluster-wide queues, then per-instance detail.
 * A reader who opens this during an incident should get the answer before
 * scrolling, and never have to assemble it from a grid of numbers.
 *
 * The queue/instance split is load-bearing: queue state is cluster-wide (every
 * instance consumes the same Redis, so the numbers do not scale with instance
 * count) while memory and event-loop lag are per-instance.
 */
import { useMemo, useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MonitoringInstance, MonitoringSnapshot, ProcessRole } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { useMonitoringTrend } from "@aibuddy/app/hooks/use-monitoring-trend";
import { useAdminMonitoring } from "@aibuddy/web-admin/hooks/use-admin";

import {
  BacklogSpill,
  CapacityLanes,
  FlowArrow,
  FlowNode,
  formatAge,
  InstanceCardSkeleton,
  MemoryCeiling,
  MonitoringHeaderSkeleton,
  ProcessDetail,
  ProcessRow,
  QueueAges,
  severityFor,
  StatusPill,
  ThroughputSpark,
  TrendNote,
  type Severity,
} from "./components/monitoring-primitives";

const REFRESH_MS = 5_000;

/**
 * Per-queue age thresholds, in ms.
 *
 * Deliberately not one global number: a minute of queueing is unremarkable for
 * indexing and a problem for credits, and an agent run legitimately takes
 * minutes while a credit deduction never should.
 */
const QUEUE_THRESHOLDS: Record<string, { waitWarnMs: number; stuckWarnMs: number }> = {
  agent: { waitWarnMs: 60_000, stuckWarnMs: 20 * 60_000 },
  critical: { waitWarnMs: 15_000, stuckWarnMs: 60_000 },
  llm: { waitWarnMs: 120_000, stuckWarnMs: 10 * 60_000 },
  indexing: { waitWarnMs: 300_000, stuckWarnMs: 10 * 60_000 },
  scheduling: { waitWarnMs: 60_000, stuckWarnMs: 5 * 60_000 },
  nudge: { waitWarnMs: 120_000, stuckWarnMs: 5 * 60_000 },
};
const DEFAULT_THRESHOLDS = { waitWarnMs: 60_000, stuckWarnMs: 10 * 60_000 };

function processOf(instance: MonitoringInstance, role: ProcessRole) {
  return instance.processes.find((p) => p.role === role) ?? null;
}

/** Worst severity across a host's processes — what its pill should show. */
function instanceSeverity(instance: MonitoringInstance): Severity {
  if (instance.stale) return "warn";
  let worst: Severity = "ok";
  for (const p of instance.processes) {
    const s = severityFor(p.metrics.heapUsedMb, p.metrics.heapLimitMb);
    if (s === "crit") return "crit";
    if (s === "warn") worst = "warn";
  }
  return worst;
}

interface Concern {
  severity: Severity;
  host: string;
  title: string;
  detail: string;
}

/**
 * Current-state concerns only — no evaluation periods, no trend extrapolation.
 * Everything here is derivable from the snapshot in hand, which is what keeps
 * this page free of a time-series store.
 */
function collectConcerns(snapshot: MonitoringSnapshot, t: (k: string, d: string) => string): Concern[] {
  const out: Concern[] = [];

  for (const instance of snapshot.instances) {
    if (instance.stale) {
      out.push({
        severity: "warn",
        host: instance.host,
        title: t("monitoring.concern.staleTitle", "No metrics reported"),
        detail: t(
          "monitoring.concern.staleDetail",
          "May be mid-deploy or may be wedged — monitoring cannot tell the two apart.",
        ),
      });
      continue;
    }
    for (const p of instance.processes) {
      if (severityFor(p.metrics.heapUsedMb, p.metrics.heapLimitMb) === "crit") {
        out.push({
          severity: "crit",
          host: instance.host,
          title: t("monitoring.concern.heapTitle", "Heap near its limit"),
          detail: `${p.role} · ${Math.round(p.metrics.heapUsedMb)} / ${Math.round(p.metrics.heapLimitMb)} MB`,
        });
      }
    }
  }

  for (const q of snapshot.queues) {
    const thresholds = QUEUE_THRESHOLDS[q.name] ?? DEFAULT_THRESHOLDS;
    // Ranked above backlog: a wedged slot never frees itself, whereas a backlog
    // with healthy throughput drains on its own.
    if (q.oldestActiveMs != null && q.oldestActiveMs >= thresholds.stuckWarnMs) {
      out.push({
        severity: "crit",
        host: q.name,
        title: t("monitoring.concern.stuckTitle", "A job may be stuck"),
        detail: `${q.name} · ${t("monitoring.oldestRunning", "Oldest running")} ${formatAge(q.oldestActiveMs)}`,
      });
    }
    if (q.oldestWaitingMs != null && q.oldestWaitingMs >= thresholds.waitWarnMs) {
      out.push({
        severity: "warn",
        host: q.name,
        title: t("monitoring.concern.waitTitle", "Jobs are waiting too long"),
        detail: `${q.name} · ${t("monitoring.oldestWaiting", "Oldest waiting")} ${formatAge(q.oldestWaitingMs)}`,
      });
    }
    if (q.capacity > 0 && q.waiting > q.capacity) {
      out.push({
        severity: "warn",
        host: q.name,
        title: t("monitoring.concern.backlogTitle", "Backlog exceeds capacity"),
        detail: `${q.name} · ${q.waiting} ${t("monitoring.queued", "queued")} / ${q.capacity}`,
      });
    }
  }

  return out;
}

export function MonitoringPage() {
  const { t } = useTranslation("admin");
  const [paused, setPaused] = useState(false);
  const { data, isLoading, error, refetch, isFetching } = useAdminMonitoring({
    refetchInterval: paused ? false : REFRESH_MS,
  });
  // Instances and queues answer different questions — per-host resource pressure
  // vs cluster-wide backlog — so they are separate views rather than a long scroll.
  const [tab, setTab] = useState("instances");
  // Deep metrics are diagnostic — they answer "why", once the summary has
  // already said something is wrong. One card open at a time keeps that focus.
  const [expanded, setExpanded] = useState<string | null>(null);

  const trends = useMonitoringTrend(data);

  const concerns = useMemo(() => (data ? collectConcerns(data, t) : []), [data, t]);

  /** Cluster roll-up for the flow strip — queue numbers are global, so they sum directly. */
  const totals = useMemo(() => {
    const q = data?.queues ?? [];
    return {
      waiting: q.reduce((n, x) => n + x.waiting, 0),
      active: q.reduce((n, x) => n + x.active, 0),
      capacity: q.reduce((n, x) => n + x.capacity, 0),
      failed: q.reduce((n, x) => n + x.failed, 0),
    };
  }, [data]);

  const verdict = useMemo(() => {
    if (!data) return null;
    const crit = concerns.filter((c) => c.severity === "crit").length;
    const warn = concerns.filter((c) => c.severity === "warn").length;
    if (crit > 0)
      return {
        severity: "crit" as Severity,
        text: t("monitoring.verdict.crit", "Attention needed"),
      };
    if (warn > 0)
      return {
        severity: "warn" as Severity,
        text: t("monitoring.verdict.warn", "Degraded"),
      };
    return { severity: "ok" as Severity, text: t("monitoring.verdict.ok", "All systems normal") };
  }, [data, concerns, t]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.monitoring", "Monitoring") },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPaused((p) => !p)}>
              {paused
                ? t("monitoring.resume", "Resume auto-refresh")
                : t("monitoring.autoRefresh", "Auto-refresh · 5s")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            </Button>
          </div>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="px-4 pt-0 pb-2">
          {isLoading && !data ? (
            <>
              <MonitoringHeaderSkeleton />
              <Skeleton className="mb-5 h-9 w-56 rounded-lg" />
              <div className="grid gap-3 sm:grid-cols-2">
                <InstanceCardSkeleton />
                <InstanceCardSkeleton />
              </div>
            </>
          ) : error ? (
            <div className="flex items-center gap-2 py-16 text-sm text-[var(--token-error)]">
              <AlertCircle className="size-4" />
              {t("monitoring.error", "Could not load runtime metrics")}
            </div>
          ) : data ? (
            <>
              {/* ── 结论 ── */}
              {verdict && (
                <div className="mb-7 flex items-start gap-3.5">
                  <span
                    className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${
                      verdict.severity === "crit"
                        ? "bg-[var(--token-error)]/12"
                        : verdict.severity === "warn"
                          ? "bg-[var(--token-warning)]/12"
                          : "bg-[var(--token-success)]/12"
                    }`}
                  >
                    <span
                      className={`size-2 rounded-full ${
                        verdict.severity === "crit"
                          ? "bg-[var(--token-error)]"
                          : verdict.severity === "warn"
                            ? "bg-[var(--token-warning)]"
                            : "bg-[var(--token-success)]"
                      }`}
                    />
                  </span>
                  <div>
                    <div className="text-lg font-semibold tracking-tight">{verdict.text}</div>
                    <div className="text-muted-foreground text-xs">
                      {t("monitoring.instancesReporting", "{{count}} instance(s) reporting", {
                        count: data.instances.filter((i) => !i.stale).length,
                      })}
                      {" · "}
                      {t("monitoring.updatedAt", "updated")} {new Date(data.generatedAt).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              )}

              {/* Where work piles up, read before any per-resource number. */}
              <section className="mb-8">
                <div className="mb-3 flex items-baseline gap-2.5">
                  <h2 className="text-sm font-semibold">{t("monitoring.flow", "Request path")}</h2>
                  <span className="text-muted-foreground text-xs">
                    {t("monitoring.flowNote", "Where work piles up, before any per-resource number")}
                  </span>
                </div>
                <div className="card flex items-stretch overflow-x-auto rounded-xl px-2 py-3">
                  <FlowNode
                    scope={t("monitoring.perHost", "Per host")}
                    title={t("monitoring.apiTier", "API tier")}
                    value={`${data.instances.filter((i) => !i.stale).length}`}
                    unit={`/ ${data.instances.length}`}
                    note={t("monitoring.reporting", "reporting")}
                  />
                  <FlowArrow />
                  <FlowNode
                    scope={t("monitoring.clusterWide", "Cluster-wide")}
                    title={t("monitoring.queues", "Queues")}
                    value={`${totals.waiting}`}
                    unit={t("monitoring.queued", "queued")}
                    note={t("monitoring.acrossQueues", "across {{n}} queues", { n: data.queues.length })}
                    hot={totals.capacity > 0 && totals.waiting > totals.capacity}
                  />
                  <FlowArrow />
                  <FlowNode
                    scope={t("monitoring.clusterWide", "Cluster-wide")}
                    title={t("monitoring.workerTier", "Worker tier")}
                    value={`${totals.active}`}
                    unit={`/ ${totals.capacity}`}
                    note={t("monitoring.slotsInUse", "slots in use")}
                  />
                  <FlowArrow />
                  <FlowNode
                    scope={t("monitoring.outcome", "Outcome")}
                    title={t("monitoring.failures", "Failures")}
                    value={`${totals.failed}`}
                    note={t("monitoring.retained", "retained")}
                    hot={totals.failed > 0}
                  />
                </div>
              </section>

              {/* ── 需要注意 ── */}
              {concerns.length > 0 && (
                <div className="card mb-7 divide-y divide-[var(--border)] overflow-hidden rounded-xl !border-[var(--token-error)]/25">
                  {concerns.map((c, i) => (
                    <div key={i} className="flex items-center gap-3 px-4 py-3">
                      <span
                        className={`size-1.5 shrink-0 rounded-full ${
                          c.severity === "crit" ? "bg-[var(--token-error)]" : "bg-[var(--token-warning)]"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm">
                          <span className="font-mono font-medium">{c.host}</span> {c.title}
                        </div>
                        <div className="text-muted-foreground text-xs">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <Tabs value={tab} onValueChange={setTab} className="gap-5">
                <TabsList className="gap-1">
                  <TabsTrigger value="instances" className="px-4">
                    {t("monitoring.instances", "Instances")}
                    <span className="text-muted-foreground ml-1.5 tabular-nums">{data.instances.length}</span>
                  </TabsTrigger>
                  <TabsTrigger value="queues" className="px-4">
                    {t("monitoring.queues", "Queues")}
                    {totals.failed > 0 && (
                      <span className="ml-1.5 font-semibold text-[var(--token-error)] tabular-nums">
                        {totals.failed}
                      </span>
                    )}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="queues" forceMount className="data-[state=inactive]:hidden">
                  <p className="text-muted-foreground mb-3 text-xs">
                    {t("monitoring.queuesNote", "Every instance consumes the same Redis — these numbers are global")}
                  </p>

                  {/* Without this the reader has to infer from per-card small print
                    why nothing is running anywhere — the common dev case, where
                    it looks like a bug rather than an absent process. */}
                  {data.queuesAvailable && data.queues.every((q) => q.capacity === 0) && (
                    <div className="mb-3 rounded-lg border border-[var(--token-warning)]/30 bg-[var(--token-warning)]/8 px-4 py-2.5 text-xs">
                      <span className="font-medium text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
                        {t("monitoring.noWorkerAnywhere", "No worker process is consuming any queue")}
                      </span>
                      <span className="text-muted-foreground">
                        {" — "}
                        {t(
                          "monitoring.noWorkerHint",
                          "queued jobs will not start. In development the worker runs separately: pnpm --filter @aibuddy/server dev:worker",
                        )}
                      </span>
                    </div>
                  )}

                  {!data.queuesAvailable ? (
                    <div className="card text-muted-foreground rounded-xl px-4 py-6 text-sm">
                      {t("monitoring.noRedis", "Redis is not configured — queue metrics unavailable")}
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {data.queues.map((q) => (
                        <div
                          key={q.name}
                          className={`card rounded-xl p-4 ${q.failed > 0 ? "!border-[var(--token-error)]/40" : ""}`}
                        >
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono text-sm font-semibold">{q.name}</span>
                            <span className="text-muted-foreground ml-auto text-xs">
                              {q.schedulerCount != null && (
                                <>
                                  {t("monitoring.schedules", "{{n}} schedules", { n: q.schedulerCount })}
                                  <span className="text-muted-foreground/50"> · </span>
                                </>
                              )}
                              {t("monitoring.perWorker", "{{n}}/worker", { n: q.concurrencyPerWorker })}
                            </span>
                          </div>
                          {/* What the queue is for. Utilisation is only readable if you
                            know whether the work is latency-critical or deferrable. */}
                          <div className="text-muted-foreground/70 text-xs">
                            {t(`monitoring.queueDesc.${q.name}`, "")}
                          </div>

                          <div className="mt-4 mb-3.5">
                            <QueueAges
                              oldestWaitingMs={q.oldestWaitingMs}
                              oldestActiveMs={q.oldestActiveMs}
                              {...(QUEUE_THRESHOLDS[q.name] ?? DEFAULT_THRESHOLDS)}
                            />
                          </div>

                          {/* Utilisation, demoted: it is a capacity signal, and on its
                            own cannot tell busy from wedged — the ages above do. */}
                          <div className="mb-2 flex items-center gap-2">
                            <CapacityLanes
                              active={q.active}
                              capacity={q.capacity}
                              concurrencyPerWorker={q.concurrencyPerWorker}
                            />
                            <BacklogSpill waiting={q.waiting} />
                          </div>

                          <div className="text-muted-foreground flex items-center gap-3 text-xs">
                            {q.capacity > 0 ? (
                              <span>
                                <span className="text-foreground font-mono font-medium tabular-nums">{q.active}</span>
                                <span className="font-mono tabular-nums"> / {q.capacity}</span>{" "}
                                {t("monitoring.running", "running")}
                              </span>
                            ) : (
                              // No capacity is not "idle" — nothing is consuming this
                              // queue, so anything enqueued just accumulates.
                              <span className="font-medium text-[var(--token-warning)]">
                                {t("monitoring.noWorker", "No worker consuming")}
                              </span>
                            )}
                            <ThroughputSpark
                              perMin={q.throughputPerMin}
                              currentMinute={q.completedThisMinute}
                              failuresPerMin={q.failuresPerMin}
                            />
                            {trends.samples >= 3 && (trends.queues[q.name]?.backlogDelta ?? 0) > 0 && (
                              <TrendNote
                                text={`+${trends.queues[q.name].backlogDelta} ${t("monitoring.backlogRising", "backlog")}`}
                                tone="warn"
                              />
                            )}
                            <span className="flex-1" />
                            {/* Both states share one box: a padded pill next to bare
                              text sits on a different baseline, so the footer
                              shifted depending on whether a queue had failures. */}
                            <span
                              className={`rounded-full px-2 py-0.5 ${
                                q.failed > 0
                                  ? "bg-[var(--token-error)]/12 font-semibold text-[var(--token-error-dark)] dark:text-[var(--token-error)]"
                                  : "text-muted-foreground/60"
                              }`}
                            >
                              {q.failed > 0
                                ? `${t("monitoring.failed", "failed")} ${q.failed}`
                                : t("monitoring.noFailures", "no failures")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="instances" forceMount className="data-[state=inactive]:hidden">
                  <p className="text-muted-foreground mb-3 text-xs">
                    {t("monitoring.instancesNote", "Each container runs an API and a worker process")}
                  </p>

                  {data.instances.length === 0 && (
                    // An empty list here is almost always the dev gate rather than an
                    // outage, and silence would read as a broken page. Say which.
                    <div className="card text-muted-foreground rounded-xl px-4 py-6 text-sm">
                      <div className="text-foreground mb-1 font-medium">
                        {t("monitoring.noInstances", "No instance is reporting")}
                      </div>
                      {t(
                        "monitoring.noInstancesHint",
                        "Processes publish metrics only in production, or when RUNTIME_HEARTBEAT=true. Redis must also be reachable — without it there is nowhere to publish.",
                      )}
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    {data.instances.map((instance) => {
                      const api = processOf(instance, "api");
                      const worker = processOf(instance, "worker");
                      const severity = instanceSeverity(instance);
                      return (
                        <div
                          key={instance.host}
                          className={`card rounded-xl p-4 ${
                            severity === "crit" ? "!border-[var(--token-error)]/40" : ""
                          }`}
                        >
                          <div className="mb-3 flex items-center gap-2">
                            <div className="min-w-0">
                              <div className="truncate font-mono text-sm font-semibold">{instance.host}</div>
                              <div className="text-muted-foreground text-xs">
                                {instance.stale
                                  ? t("monitoring.stalledReporting", "Reporting stalled")
                                  : t("monitoring.uptime", "up {{h}}h", {
                                      h: Math.round((api?.metrics.uptimeS ?? worker?.metrics.uptimeS ?? 0) / 3600),
                                    })}
                              </div>
                            </div>
                            <span className="ml-auto">
                              <StatusPill
                                severity={severity}
                                label={
                                  instance.stale
                                    ? t("monitoring.noDataLabel", "No data")
                                    : severity === "crit"
                                      ? t("monitoring.heapHigh", "Heap high")
                                      : t("monitoring.normal", "Normal")
                                }
                              />
                            </span>
                          </div>

                          {(api || worker) && (
                            <div className="mb-3">
                              <MemoryCeiling
                                ceilingMb={api?.metrics.containerLimitMb ?? worker?.metrics.containerLimitMb ?? null}
                                // RSS, not heap: the cgroup bounds resident memory,
                                // and heapUsed excludes off-heap and native pages —
                                // under-reporting the pressure this card exists to show.
                                usedMb={(api?.metrics.rssMb ?? 0) + (worker?.metrics.rssMb ?? 0)}
                                allocatedMb={(api?.metrics.heapLimitMb ?? 0) + (worker?.metrics.heapLimitMb ?? 0)}
                              />
                            </div>
                          )}

                          {trends.samples >= 3 && (trends.instances[instance.host]?.heapMbPerHour ?? 0) > 5 && (
                            <div className="mb-2">
                              <TrendNote
                                text={t("monitoring.heapRising", "heap +{{n}} MB/h", {
                                  n: trends.instances[instance.host].heapMbPerHour,
                                })}
                                tone="warn"
                              />
                            </div>
                          )}

                          <div className="flex flex-col gap-2.5 border-t pt-3">
                            <ProcessRow
                              label="API"
                              usedMb={api?.metrics.heapUsedMb ?? null}
                              limitMb={api?.metrics.heapLimitMb ?? null}
                              lagMaxMs={api?.metrics.eventLoopLagMaxMs ?? null}
                            />
                            <ProcessRow
                              label="Worker"
                              usedMb={worker?.metrics.heapUsedMb ?? null}
                              limitMb={worker?.metrics.heapLimitMb ?? null}
                              lagMaxMs={worker?.metrics.eventLoopLagMaxMs ?? null}
                            />
                          </div>

                          {(api || worker) && (
                            <button
                              type="button"
                              onClick={() => setExpanded(expanded === instance.host ? null : instance.host)}
                              className="text-muted-foreground hover:text-foreground mt-3 flex w-full items-center justify-center gap-1 text-xs"
                            >
                              {expanded === instance.host ? (
                                <>
                                  {t("monitoring.hideDetail", "Hide detail")}
                                  <ChevronUp className="size-3.5" />
                                </>
                              ) : (
                                <>
                                  {t("monitoring.showDetail", "Runtime detail")}
                                  <ChevronDown className="size-3.5" />
                                </>
                              )}
                            </button>
                          )}

                          {expanded === instance.host && (
                            <div>
                              {api && <ProcessDetail label="API" metrics={api.metrics} />}
                              {worker && <ProcessDetail label="Worker" metrics={worker.metrics} />}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </TabsContent>
              </Tabs>
            </>
          ) : null}
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
