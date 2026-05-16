/**
 * Redis client — lazy singleton with publisher/subscriber dual connections.
 *
 * ioredis requires a dedicated connection for SUBSCRIBE operations.
 * Returns null when REDIS_URL is not set (local dev without Redis).
 * All consumers must handle the null case gracefully.
 */

import Redis from "ioredis";

import { createLogger } from "./logger";

const log = createLogger("redis");

export interface RedisClients {
  /** Used for GET/SET/APPEND/PUBLISH and general data operations */
  publisher: Redis;
  /** Used for SUBSCRIBE/UNSUBSCRIBE (ioredis requires a separate connection) */
  subscriber: Redis;
}

let instance: RedisClients | null = null;

/**
 * Get Redis publisher/subscriber pair. Returns null when REDIS_URL is not set.
 */
export function getRedisClients(): RedisClients | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  if (!instance) {
    // `maxRetriesPerRequest: null` is required by BullMQ Workers (they use blocking
    // commands like BLPOP and reject any retry budget — see BullMQ source: redis-connection
    // checkBlockingOptions). In ioredis, `null` means "infinite retries", NOT "no retries"
    // — i.e. more tolerant of transient network blips than a finite number, so it's also
    // safe for the non-BullMQ consumers here (task-lock, resumable-stream pub/sub).
    // Both paths share this client; using a finite value here crashes BullMQ at Worker
    // construction.
    const options = { maxRetriesPerRequest: null };
    const publisher = new Redis(url, options);
    const subscriber = new Redis(url, options);

    publisher.on("error", (err) => log.error("publisher.error", { error: err }));
    subscriber.on("error", (err) => log.error("subscriber.error", { error: err }));

    instance = { publisher, subscriber };
    log.info("clients.created", { url: url.replace(/\/\/.*@/, "//<redacted>@") });
  }

  return instance;
}

/**
 * Get a single Redis client (publisher). Convenience wrapper for consumers
 * that don't need pub/sub (e.g., task-lock).
 */
export function getRedisClient(): Redis | null {
  return getRedisClients()?.publisher ?? null;
}
