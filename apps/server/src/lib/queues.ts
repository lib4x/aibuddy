/**
 * BullMQ Queue instances — lazy singleton shared by job producers and consumers.
 *
 * Returns null when REDIS_URL is not set (local dev without Redis).
 */

import { Queue } from "bullmq";

import { getRedisClient } from "./redis";

export const QUEUE_NAMES = ["critical", "llm", "indexing", "scheduling", "nudge", "agent"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/** Per-process concurrency for each queue consumer. Agent runs are IO-bound. */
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
