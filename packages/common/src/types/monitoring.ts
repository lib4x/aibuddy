/**
 * Runtime observability types for the admin monitoring page.
 *
 * Two scopes, and the split matters for how the UI reads: queue state is
 * CLUSTER-WIDE (every instance consumes the same Redis, so the numbers do not
 * multiply with instance count), while process metrics are PER-INSTANCE.
 */

/** The two processes supervisord runs inside one container. */
export type ProcessRole = "api" | "worker";

export interface ProcessMetrics {
  rssMb: number;
  heapUsedMb: number;
  /** V8's ceiling — what --max-old-space-size resolved to. The denominator that makes heapUsedMb meaningful. */
  heapLimitMb: number;
  eventLoopLagP99Ms: number;
  /**
   * Worst lag in the reporting window. Percentiles cannot see occasional stalls
   * (one 800ms block is ~0.03% of a 60s window), so this is the field to alert on.
   */
  eventLoopLagMaxMs: number;
  activeResources: number;
  /**
   * Active handles by type. A count alone cannot distinguish healthy load from a
   * leak; the breakdown can — hundreds of TCPSocketWrap with flat traffic is a
   * socket leak, and nothing else in this payload would show it.
   */
  handleTypes: Record<string, number>;
  /**
   * V8's committed heap. heapUsed against heapTotal shows GC pressure that
   * heapUsed against the limit hides: a process can sit at 30% of its limit and
   * still be collecting constantly.
   */
  heapTotalMb: number;
  /**
   * Off-heap memory: Buffers, ArrayBuffers, native allocations.
   *
   * --max-old-space-size does NOT bound this, so it is invisible to every other
   * memory number here while still counting against the container limit — the
   * gap the deploy's memory budget explicitly worries about, given this server
   * streams AI responses and handles uploads.
   */
  externalMb: number;
  arrayBuffersMb: number;
  /** Share of one core used over the last reporting interval. */
  cpuPercent: number | null;
  /**
   * Contexts detached but not yet collected. Steadily rising is one of the few
   * unambiguous leak signals V8 exposes.
   */
  detachedContexts: number;
  uptimeS: number;
  /**
   * The container's cgroup memory ceiling — the budget BOTH processes share, and
   * the number the OOM killer actually enforces. Null outside a container (or on
   * a host without cgroup v2), where there is no such ceiling to report.
   */
  containerLimitMb: number | null;
}

export interface InstanceProcess {
  role: ProcessRole;
  metrics: ProcessMetrics;
  /** ISO timestamp of the report this came from. */
  reportedAt: string;
}

export interface MonitoringInstance {
  /** Hostname as the container sees it — the instance identity. */
  host: string;
  processes: InstanceProcess[];
  /**
   * True when no process on this host reported recently. Deliberately distinct
   * from healthy: a silent instance may be mid-rolling-deploy or may be wedged,
   * and monitoring cannot tell which. Surfacing it as its own state stops a
   * silent failure from reading as "fine".
   */
  stale: boolean;
}

export interface QueueSnapshot {
  name: string;
  /** Concurrency one worker process runs this queue at. */
  concurrencyPerWorker: number;
  /** concurrencyPerWorker x reporting worker count — the cluster's parallel capacity. */
  capacity: number;
  active: number;
  waiting: number;
  delayed: number;
  failed: number;
  /**
   * RETAINED completed jobs, not a lifetime total — the value depends on each
   * queue's removeOnComplete setting. Label it as such in any UI.
   */
  completed: number;
  /**
   * How long the oldest queued job has been waiting. The SLO-relevant number:
   * a backlog of 24 says nothing on its own (it may drain in seconds), but "the
   * oldest has waited 8 minutes" is someone actually kept waiting.
   */
  oldestWaitingMs: number | null;
  /**
   * How long the oldest in-flight job has been running. Detects the failure that
   * utilisation alone cannot see: slots full of stuck work looks identical to
   * slots full of healthy work, and for long-running agent jobs (hung LLM call,
   * wedged sandbox) that is the likely incident.
   */
  oldestActiveMs: number | null;
  /**
   * Completed jobs per minute, most recent COMPLETE minute first, from BullMQ's
   * own counters.
   *
   * Recorded in Redis rather than derived from polling, so it survives a reload,
   * is unaffected by retention trimming the completed set, and has true
   * per-minute resolution.
   *
   * The minute in progress is NOT in here — BullMQ only flushes a bucket once a
   * job finishes in a later minute (verified: 20 jobs showed data [] then [20]
   * after the boundary). `completedThisMinute` carries the partial one, without
   * which the most recent activity is invisible and a young queue looks idle.
   */
  throughputPerMin: number[];
  /** Failures per minute over the same window, aligned index-for-index. */
  failuresPerMin: number[];
  /** Jobs finished so far in the minute still in progress. */
  completedThisMinute: number;
  /**
   * Registered repeatable schedules (BullMQ JobScheduler), where the queue has
   * any. Null elsewhere.
   *
   * A scheduler is not a job: upsertJobScheduler writes its own Redis structure,
   * so getJobCounts never sees it. Without this, a cron that fires hourly leaves
   * the scheduling queue reading as empty for 59 minutes of every hour, which is
   * indistinguishable from "no schedules exist".
   */
  schedulerCount: number | null;
}

export interface MonitoringSnapshot {
  generatedAt: string;
  instances: MonitoringInstance[];
  queues: QueueSnapshot[];
  /** Null when Redis is absent — queues are unavailable but instance data may still be present. */
  queuesAvailable: boolean;
}
