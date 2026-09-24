/**
 * BullMQ Worker entry point — separate process from the API server.
 *
 * Hosts workers for all three queues: critical, llm, indexing.
 * Uses the same DB connection and service layer as the API server.
 *
 * Start: `node --import tsx apps/server/src/worker.ts`
 * Or via package.json: `pnpm worker`
 */

import "dotenv/config";
// Must sit AFTER dotenv (LOG_FILE loaded) and BEFORE @/lib/logger (which reads
// LOG_FILE at init) — sends worker logs to ./logs/worker.log, not server.log.
import "./bootstrap/worker-log";

import { Worker, type Job } from "bullmq";
import Redis from "ioredis";

import { runWithUsageContext, setUsageSink, type UsageContext, type UsageSource } from "@aibuddy/ai";
import type { JobName, JobPayloadMap } from "@aibuddy/core";
import { setLogger } from "@aibuddy/logger";

import { abortManager, SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { createLogger, flushLogger, logger } from "@/lib/logger";
import { initOtel, shutdownOtel } from "@/lib/otel";
import { QUEUE_CONCURRENCY, QUEUE_METRICS_POINTS } from "@/lib/queues";
import { startRuntimeHeartbeat } from "@/lib/runtime-heartbeat";
import { runWithTrace } from "@/lib/trace-context";
import { initAgentRuntime } from "@/bootstrap/agent-runtime";
import { createServerUsageSink } from "@/infra/usage-sink";

import { consumeCredit } from "./jobs/credit-consumer";
import { convertKnowledgeDocument } from "./jobs/knowledge-convert";
import { extractMemory } from "./jobs/memory-worker";
import { indexResource } from "./jobs/resource-indexer";
import { runTaskJob } from "./jobs/task-run";

const log = createLogger("worker");

// Install the ambient logger (@aibuddy/logger). The worker is a separate
// process from the API server, so it must install its own — job processors
// build backend modules that log via getLogger("module").
setLogger(logger);

// Operational tracing (server-only). No-op unless OTEL_TRACES_ENABLED=true. The
// worker is where agent runs execute, so its spans are the interesting ones.
initOtel("aibuddy-worker");

// Tool registry + skill subsystem are process-global singletons; the worker is a
// separate process from the API, so it must init them itself — otherwise the
// agents it runs have no tools/skills. (No reconcile: the DB skill mirror is the
// API's concern.)
initAgentRuntime();

// Install the model-usage metering sink (product lane) — the worker is a separate
// process, so it installs its own (like the logger above). Background jobs (memory,
// task-inline title/compaction, knowledge indexing) meter through this.
setUsageSink(createServerUsageSink());

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  // Exit 0, not 1. `pnpm dev` now starts this alongside the API, and a non-zero
  // exit makes turbo tear the whole dev run down — which would break the
  // Redis-free flow that JOB_QUEUE_MODE=inline exists to support. Without Redis
  // there is simply nothing for a worker to consume; that is a valid setup, not
  // a failure.
  log.warn("worker.no_redis", {}, "REDIS_URL is not set — nothing to consume, exiting. Jobs run inline in the API.");
  process.exit(0);
}

const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

// ── Job name → processor mapping ──
//
// Mapped over `JobName`: exhaustive (a new job in JobPayloadMap forces an entry
// here) and each processor's payload type is checked against the map — the
// worker can't drift from what the enqueue sites serialize.
type JobProcessors = { [K in JobName]: (job: Job<JobPayloadMap[K]>) => Promise<void> };

const JOB_PROCESSORS: JobProcessors = {
  "task.run": runTaskJob,
  "credit.consume": consumeCredit,
  "memory.extraction": extractMemory,
  "resource.index": indexResource,
  "knowledge.convert": convertKnowledgeDocument,
};

// ── Usage attribution per job ──
//
// The worker runs outside any HTTP request, so model calls inside a job would
// otherwise meter as `unknown`. Establish a usage context per job so every model
// call it makes inherits the right source + userId (see the metering seam in
// @aibuddy/ai). `credit.consume` makes no model call, so it needs no mapping.
const JOB_USAGE_SOURCE: Partial<Record<JobName, UsageSource>> = {
  "task.run": "task",
  "memory.extraction": "memory",
  "resource.index": "knowledge",
  "knowledge.convert": "knowledge",
};

function usageContextForJob(job: Job): UsageContext {
  const data = (job.data ?? {}) as { userId?: string; taskId?: string; conversationId?: string };
  return {
    source: JOB_USAGE_SOURCE[job.name as JobName] ?? "unknown",
    userId: data.userId,
    taskId: data.taskId,
    conversationId: data.conversationId,
  };
}

// ── Webhook notification for failed jobs ──

const WEBHOOK_URL = process.env.JOB_FAILURE_WEBHOOK_URL;

async function notifyFailure(queueName: string, job: Job | undefined, err: Error): Promise<void> {
  if (!WEBHOOK_URL) return;
  try {
    await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "job.failed",
        queue: queueName,
        jobName: job?.name,
        jobId: job?.id,
        attempt: job?.attemptsMade,
        maxAttempts: job?.opts?.attempts,
        error: err.message,
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (webhookErr) {
    log.warn("webhook.send_failed", { error: webhookErr });
  }
}

// ── Worker factory ──

function createQueueWorker(queueName: string, concurrency: number): Worker {
  const worker = new Worker(
    queueName,
    async (job) => {
      // Heterogeneous dispatch boundary: job.name is a runtime string and
      // job.data is unknown, so the precise per-job typing in JOB_PROCESSORS
      // can't carry through here — one localized cast. The type safety lives at
      // the definition site (each handler checked against its payload).
      const processor = (JOB_PROCESSORS as Record<string, ((job: Job) => Promise<void>) | undefined>)[job.name];
      if (!processor) {
        log.error("worker.unknown_job", { queue: queueName, jobName: job.name });
        return;
      }
      // One OTel span + trace ALS + usage-attribution ALS per job: the job's logs
      // and its AI SDK spans share one trace id, and every model call it makes is
      // metered with the job's source + userId (the worker runs outside any HTTP
      // request, so without this its model usage would attribute as `unknown`).
      await runWithTrace(`job:${job.name}`, { scope: `job:${job.name}` }, () =>
        runWithUsageContext(usageContextForJob(job), () => processor(job)),
      );
    },
    { connection, concurrency, metrics: { maxDataPoints: QUEUE_METRICS_POINTS } },
  );

  worker.on("active", (job) => {
    log.info("worker.active", {
      queue: queueName,
      jobName: job.name,
      jobId: job.id,
      attempt: job.attemptsMade + 1,
    });
  });

  worker.on("completed", (job) => {
    log.info("worker.completed", {
      queue: queueName,
      jobName: job.name,
      jobId: job.id,
      duration: job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : undefined,
    });
  });

  worker.on("failed", (job, err) => {
    const isExhausted = job ? job.attemptsMade >= (job.opts?.attempts ?? 1) : false;
    log.error("worker.failed", {
      queue: queueName,
      jobName: job?.name,
      jobId: job?.id,
      attempt: job?.attemptsMade,
      maxAttempts: job?.opts?.attempts,
      exhausted: isExhausted,
      error: err.message,
    });

    // Webhook only on final failure (all retries exhausted)
    if (isExhausted) {
      void notifyFailure(queueName, job, err);
    }
  });

  worker.on("stalled", (jobId) => {
    log.warn("worker.stalled", { queue: queueName, jobId });
  });

  worker.on("error", (err) => {
    log.error("worker.error", { queue: queueName, error: err.message });
  });

  return worker;
}

// ── Start workers ──

// Concurrency comes from QUEUE_CONCURRENCY so the monitoring route reports the
// capacity these workers actually have. Agent runs are long-lived but IO-bound
// (awaiting LLM / tools), so one worker handles many; scale by adding workers.
const workers = (["critical", "llm", "indexing", "agent"] as const).map((name) =>
  createQueueWorker(name, QUEUE_CONCURRENCY[name]),
);

log.info("worker.started", { queues: ["critical", "llm", "indexing", "agent"] });

// Runtime-health heartbeat. The worker has no HTTP endpoint, so it also writes a
// liveness file that the container healthcheck reads (see docker-compose.yaml).
// On by default in prod (compose sets NODE_ENV=production); opt in for local dev
// with RUNTIME_HEARTBEAT=true.
const stopRuntimeHeartbeat =
  process.env.NODE_ENV === "production" || process.env.RUNTIME_HEARTBEAT === "true"
    ? startRuntimeHeartbeat({
        publishAs: "worker",
        livenessFile: process.env.WORKER_LIVENESS_FILE ?? "/tmp/worker-heartbeat",
      })
    : null;

// ── Graceful shutdown ──

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  const startedAt = Date.now();
  log.info("worker.shutting_down", { signal });

  // 硬超时兜底 —— 忽略 abort 信号的工具不能把退出流程永远卡死。须 < 编排器 grace period。
  const hardExitTimer = setTimeout(() => {
    log.warn(
      "worker.shutdown_timeout",
      { durationMs: Date.now() - startedAt },
      "Graceful shutdown exceeded 10s, forcing exit",
    );
    void flushLogger().then(() => process.exit(1));
  }, 10_000);
  if (typeof hardExitTimer.unref === "function") hardExitTimer.unref();

  try {
    stopRuntimeHeartbeat?.();
    // 先让 worker 停止拉取新 job(close 返回前会等活跃 job),再 abort 正在跑的 agent ——
    // abort 把活跃 job 从"跑到自然结束"(可能几分钟)变成"就地收尾并落库",于是 close()
    // 很快 resolve,而不是干等完整的 agent turn。这里的 agent 就跑在本 worker 进程内,
    // 用进程内的 abortManager 直接触发即可(无需跨进程 abort-bus)。
    // drainMs 单独计时:活跃 job 收尾落库这段是停机里唯一会变长的部分。整段共享一个
    // drain 预算(< 10s 硬超时),避免 `await closing` 无界:job 收敛后 close() 会很快
    // resolve;若某 job 不响应 abort,用剩余预算兜住后放行,由 process.exit 丢弃它。
    const DRAIN_BUDGET_MS = 8_000;
    const drainStartedAt = Date.now();
    const closing = Promise.all(workers.map((w) => w.close()));
    await abortManager.abortAll(SHUTDOWN_ABORT_REASON, DRAIN_BUDGET_MS);
    const remainingMs = Math.max(0, DRAIN_BUDGET_MS - (Date.now() - drainStartedAt));
    await Promise.race([closing, new Promise<void>((resolve) => setTimeout(resolve, remainingMs))]);
    log.info("worker.agents_drained", { drainMs: Date.now() - drainStartedAt });
    await connection.quit();
    log.info("worker.stopped", { durationMs: Date.now() - startedAt });
    await shutdownOtel();
    await flushLogger();
    process.exit(0);
  } catch (error) {
    log.error("worker.shutdown_failed", { error, durationMs: Date.now() - startedAt });
    await flushLogger();
    process.exit(1);
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// Crash visibility — route uncaught errors through the logger (so they reach
// worker.log) + flush before exit; otherwise a crash while tearing down a job
// on shutdown dies on stderr only and the log stops mid-sequence.
process.on("uncaughtException", (error) => {
  log.error(
    "process.uncaught_exception",
    { error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error) },
    "Uncaught exception",
  );
  void flushLogger().then(() => process.exit(1));
});
process.on("unhandledRejection", (reason) => {
  log.error(
    "process.unhandled_rejection",
    { reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : String(reason) },
    "Unhandled promise rejection",
  );
});
