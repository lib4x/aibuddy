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

import { Worker, type Job } from "bullmq";
import Redis from "ioredis";

import { setLogger, type JobName, type JobPayloadMap } from "@zapvol/backend";

import { createLogger, logger } from "@/lib/logger";
import { RequestContext } from "@/lib/request-context";

import { processCompactionSummarize } from "./jobs/compaction-summarize-worker";
import { processCreditConsume } from "./jobs/credit-consumer";
import { processMemoryExtraction } from "./jobs/memory-worker";
import { processResourceIndex } from "./jobs/resource-indexer";

const log = createLogger("worker");

// Install the ambient logger for @zapvol/backend. The worker is a separate
// process from the API server, so it must install its own — job processors
// build backend modules that log via getLogger("module").
setLogger(logger);

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  log.error("worker.no_redis", {}, "REDIS_URL is required for the worker process");
  process.exit(1);
}

const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

// ── Job name → processor mapping ──
//
// Mapped over `JobName`: exhaustive (a new job in JobPayloadMap forces an entry
// here) and each processor's payload type is checked against the map — the
// worker can't drift from what the enqueue sites serialize.
type JobProcessors = { [K in JobName]: (job: Job<JobPayloadMap[K]>) => Promise<void> };

const JOB_PROCESSORS: JobProcessors = {
  "credit.consume": processCreditConsume,
  "compaction.summarize": processCompactionSummarize,
  "memory.extraction": processMemoryExtraction,
  "resource.index": processResourceIndex,
};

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
      // ALS context per job so every downstream service log carries a traceId +
      // scope (the worker process runs outside any HTTP request).
      await RequestContext.run({ traceId: RequestContext.newTraceId(), scope: `job:${job.name}` }, () =>
        processor(job),
      );
    },
    { connection, concurrency },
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

const workers = [createQueueWorker("critical", 10), createQueueWorker("llm", 2), createQueueWorker("indexing", 5)];

log.info("worker.started", { queues: ["critical", "llm", "indexing"] });

// ── Graceful shutdown ──

async function shutdown(signal: string) {
  log.info("worker.shutting_down", { signal });
  await Promise.all(workers.map((w) => w.close()));
  await connection.quit();
  log.info("worker.stopped", {});
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
