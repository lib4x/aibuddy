/**
 * BullMQ Queue instances — lazy singleton shared by job queue and dashboard.
 *
 * Returns null when REDIS_URL is not set (local dev without Redis).
 */

import { Queue } from "bullmq";

import type { ProcessRole } from "@aibuddy/common";

import { getRedisClient } from "./redis";

export const QUEUE_NAMES = ["critical", "llm", "indexing", "scheduling", "nudge", "agent"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/**
 * Display order for monitoring, most operationally important first.
 *
 * Not the same as QUEUE_NAMES, which is only the registry. Order matters because
 * the first card is the one people actually read: `agent` carries the
 * long-running user-visible work, `critical` must never lag (credits), and the
 * rest are deferrable background jobs whose backlog is usually not worth
 * reacting to.
 */
export const QUEUE_DISPLAY_ORDER: readonly QueueName[] = [
  "agent",
  "critical",
  "llm",
  "indexing",
  "scheduling",
  "nudge",
];

/**
 * Minutes of throughput history BullMQ keeps per queue.
 *
 * Recorded inside the existing moveToFinished Lua script, so enabling it adds no
 * round trip: per finished job it is one HINCRBY, and the list is only written
 * when a job crosses a minute boundary (LPUSH + LTRIM, once a minute). Each
 * point is an integer and LTRIM caps the list, so 24h costs a few KB per queue.
 *
 * Worth having over differencing poll responses in the browser: this counts in
 * Redis, so it survives a page reload, is not distorted when retention trims the
 * completed set, and has real per-minute resolution.
 */
export const QUEUE_METRICS_POINTS = 24 * 60;

/**
 * Which process role actually consumes each queue.
 *
 * Not all of them run in the worker. `scheduling` and `nudge` are started by
 * subsystems inside index.ts, so their Workers live in the API process — which
 * means capacity for those two scales with API instances, not worker instances.
 * Getting this wrong reported "no worker consuming" for queues that were being
 * consumed perfectly well.
 */
export const QUEUE_CONSUMER: Record<QueueName, ProcessRole> = {
  agent: "worker",
  critical: "worker",
  llm: "worker",
  indexing: "worker",
  scheduling: "api",
  nudge: "api",
};

/**
 * How many jobs of each queue ONE consumer process runs at a time.
 *
 * Lives here rather than at the `new Worker()` call sites because the monitoring
 * route needs the same numbers to report capacity, and two copies would drift
 * into reporting a utilisation the workers don't actually have. `scheduling` and
 * `nudge` are started by their own subsystems, not worker.ts's main array — they
 * are still listed so capacity is complete.
 *
 * `agent` is high because its jobs are IO-bound (awaiting LLM / tools), not
 * CPU-bound. The real ceiling on it is worker heap, not this number.
 */
export const QUEUE_CONCURRENCY: Record<QueueName, number> = {
  critical: 10,
  llm: 2,
  indexing: 5,
  scheduling: 2,
  nudge: 2,
  agent: 50,
};

let instance: Record<QueueName, Queue> | null = null;

export function getQueues(): Record<QueueName, Queue> | null {
  const redis = getRedisClient();
  if (!redis) return null;

  if (!instance) {
    instance = {
      critical: new Queue("critical", { connection: redis }),
      llm: new Queue("llm", { connection: redis }),
      indexing: new Queue("indexing", { connection: redis }),
      scheduling: new Queue("scheduling", { connection: redis }),
      nudge: new Queue("nudge", { connection: redis }),
      // Dedicated queue for agent runs (task.run / chat.run). These are long-lived,
      // IO-bound (awaiting LLM/tools), so the worker runs them at high concurrency —
      // kept off the other queues so a burst of agent runs can't starve credit /
      // indexing / scheduling jobs.
      agent: new Queue("agent", { connection: redis }),
    };
  }

  return instance;
}
