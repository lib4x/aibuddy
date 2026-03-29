/**
 * Redis client — lazy singleton.
 *
 * Returns null when REDIS_URL is not set (local dev without Redis).
 * All consumers must handle the null case gracefully.
 */

import Redis from "ioredis";

import { createLogger } from "./logger";

const log = createLogger("redis");

let client: Redis | null = null;

export function getRedisClient(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  if (!client) {
    client = new Redis(url, { maxRetriesPerRequest: 3 });
    client.on("error", (err) => log.error("connection.error", { error: err }));
    log.info("client.created", { url: url.replace(/\/\/.*@/, "//<redacted>@") });
  }

  return client;
}
