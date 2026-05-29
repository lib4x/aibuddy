/**
 * BullMQ Queue instances — lazy singleton shared by job queue and dashboard.
 *
 * Returns null when REDIS_URL is not set (local dev without Redis).
 */

import { Queue } from "bullmq";

import { getRedisClient } from "./redis";

export const QUEUE_NAMES = ["critical", "llm", "indexing", "scheduling", "nudge"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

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
    };
  }

  return instance;
}
