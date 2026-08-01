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
import { AlertCircle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MonitoringInstance, MonitoringSnapshot, ProcessRole } from "@zapvol/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAdminMonitoring } from "@/hooks/queries/use-admin";

import {
  BacklogSpill,
  CapacityLanes,
  FlowArrow,
  FlowNode,
  Gauge,
  InstanceCardSkeleton,
  MemoryBudget,
  MonitoringHeaderSkeleton,
  StatusPill,
  severityFor,
  type Severity,
} from "./components/monitoring-primitives";

const REFRESH_MS = 5_000;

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
  const [focusedHost, setFocusedHost] = useState<string | null>(null);
  // Instances and queues answer different questions — per-host resource pressure
  // vs cluster-wide backlog — so they are separate views rather than a long scroll.
  const [tab, setTab] = useState("instances");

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
        <div className="px-6 py-6">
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
            <div className="text-[var(--token-error)] flex items-center gap-2 py-16 text-sm">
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
                        ? "bg-[var(--token-error-light)]"
                        : verdict.severity === "warn"
                          ? "bg-[var(--token-warning-light)]"
                          : "bg-[var(--token-success-light)]"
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
                    <div className="text-[17px] font-semibold tracking-tight">{verdict.text}</div>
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
                <div className="bg-muted/30 flex items-stretch overflow-x-auto rounded-lg border py-3">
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
                <div className="mb-7 divide-y divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--token-error)]/25">
                  {concerns.map((c, i) => (
                    <div key={i} className="bg-muted/30 flex items-center gap-3 px-4 py-3">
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
                      <Button variant="outline" size="sm" onClick={() => {
                          setFocusedHost(c.host);
                          setTab("instances");
                        }}>
                        {t("monitoring.focus", "Focus")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {focusedHost && (
                <div className="bg-primary/5 border-primary/25 mb-6 flex items-center gap-3 rounded-lg border px-4 py-2.5 text-sm">
                  <span>
                    {t("monitoring.filteredTo", "Filtered to")} <b className="font-mono">{focusedHost}</b>
                  </span>
                  <span className="flex-1" />
                  <Button variant="outline" size="sm" onClick={() => setFocusedHost(null)}>
                    {t("monitoring.clearFilter", "Clear")}
                  </Button>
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

                {!data.queuesAvailable ? (
                  <div className="text-muted-foreground bg-muted/30 rounded-lg border px-4 py-6 text-sm">
                    {t("monitoring.noRedis", "Redis is not configured — queue metrics unavailable")}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {data.queues.map((q) => (
                      <div
                        key={q.name}
                        className={`bg-muted/30 rounded-lg border p-4 ${
                          q.failed > 0 ? "border-[var(--token-error)]/40" : ""
                        }`}
                      >
                        <div className="mb-3 flex items-baseline gap-2">
                          <span className="font-mono text-sm font-semibold">{q.name}</span>
                          <span className="text-muted-foreground ml-auto font-mono text-xs tabular-nums">
                            {q.active} / {q.capacity}
                          </span>
                        </div>
                        <div className="mb-3 flex items-center gap-2">
                          <CapacityLanes active={q.active} capacity={q.capacity} />
                          <BacklogSpill waiting={q.waiting} />
                        </div>
                        <div className="text-muted-foreground flex items-center gap-3 text-xs">
                          <span>
                            {t("monitoring.perWorker", "{{n}}/worker", { n: q.concurrencyPerWorker })}
                          </span>
                          {q.delayed > 0 && (
                            <span>
                              {t("monitoring.delayed", "delayed")} {q.delayed}
                            </span>
                          )}
                          <span className="flex-1" />
                          {q.failed > 0 ? (
                            <span className="rounded-full bg-[var(--token-error-light)] px-2 py-0.5 font-semibold text-[var(--token-error)]">
                              {t("monitoring.failed", "failed")} {q.failed}
                            </span>
                          ) : (
                            <span className="text-muted-foreground/60">{t("monitoring.noFailures", "no failures")}</span>
                          )}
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
                  <div className="text-muted-foreground bg-muted/30 rounded-lg border px-4 py-6 text-sm">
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
                    const dimmed = focusedHost != null && focusedHost !== instance.host;
                    const api = processOf(instance, "api");
                    const worker = processOf(instance, "worker");
                    const severity = instanceSeverity(instance);
                    return (
                      <button
                        key={instance.host}
                        type="button"
                        onClick={() => setFocusedHost(focusedHost === instance.host ? null : instance.host)}
                        className={`bg-muted/30 rounded-lg border p-4 text-left transition-opacity ${
                          dimmed ? "opacity-40" : ""
                        } ${focusedHost === instance.host ? "border-primary" : ""} ${
                          severity === "crit" ? "border-[var(--token-error)]/40" : ""
                        }`}
                      >
                        <div className="mb-3 flex items-center gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-mono text-sm font-semibold">{instance.host}</div>
                            <div className="text-muted-foreground text-2xs">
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
                            <MemoryBudget
                              containerLimitMb={
                                api?.metrics.containerLimitMb ?? worker?.metrics.containerLimitMb ?? null
                              }
                              segments={[
                                ...(api
                                  ? [{ label: "API", limitMb: api.metrics.heapLimitMb, usedMb: api.metrics.heapUsedMb }]
                                  : []),
                                ...(worker
                                  ? [
                                      {
                                        label: "Worker",
                                        limitMb: worker.metrics.heapLimitMb,
                                        usedMb: worker.metrics.heapUsedMb,
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </div>
                        )}

                        <div className="flex flex-col gap-2.5">
                          <Gauge
                            label={t("monitoring.apiHeap", "API heap")}
                            used={api?.metrics.heapUsedMb ?? null}
                            limit={api?.metrics.heapLimitMb ?? null}
                          />
                          <Gauge
                            label={t("monitoring.workerHeap", "Worker heap")}
                            used={worker?.metrics.heapUsedMb ?? null}
                            limit={worker?.metrics.heapLimitMb ?? null}
                          />
                        </div>

                        <div className="text-muted-foreground mt-3 grid grid-cols-2 gap-2 border-t pt-2.5 text-2xs">
                          <span>
                            {t("monitoring.loopMax", "Loop max")}{" "}
                            <span className="font-mono tabular-nums">
                              {api ? `${api.metrics.eventLoopLagMaxMs}ms` : "—"}
                            </span>
                          </span>
                          <span>
                            {t("monitoring.loopMax", "Loop max")}{" "}
                            <span className="font-mono tabular-nums">
                              {worker ? `${worker.metrics.eventLoopLagMaxMs}ms` : "—"}
                            </span>
                          </span>
                        </div>
                      </button>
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
