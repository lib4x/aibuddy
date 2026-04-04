/**
 * Resumable SSE stream — Redis implementation.
 *
 * Ported from myna's lib/server/infra/resume/runtime.ts.
 *
 * Core idea: Writer is responsible for ordering via per-listener Promise chains.
 *
 * Writer side (saveStream):
 *   - Subscribes to request channel, waiting for resumer connections
 *   - Consumes source stream, APPENDs to Redis (for future resumers to read history)
 *   - Each chunk is serialized via flushChain to all registered listeners
 *
 * Resumer side (resumeStream):
 *   - Generates unique listenerId, subscribes to private data channel
 *   - Sends connection request to writer's request channel
 *   - Writer responds: read history → publish history → serialize subsequent chunks → publish done
 *   - Promise chain guarantees strict ordering, no dedup needed, no overlap no gaps
 */

import type Redis from "ioredis";

import { createLogger } from "./logger";

const log = createLogger("resumable-stream");

// ============================================================================
// Types
// ============================================================================

export type ResumableStreamStatus = "active" | "done" | "not_found";

export interface ResumableStreamContext {
  saveStream: (streamId: string, makeStream: () => ReadableStream<string>) => Promise<void>;
  resumeStream: (streamId: string) => Promise<ReadableStream<string> | null | undefined>;
  getStreamStatus: (streamId: string) => Promise<ResumableStreamStatus>;
}

export interface ResumableStreamOptions {
  redis: {
    publisher: Redis;
    subscriber: Redis;
  };
  waitUntil?: (promise: Promise<unknown>) => void;
  keyPrefix?: string;
  retentionSec?: number;
}

// ============================================================================
// Redis key / channel layout
// ============================================================================

function dataKey(prefix: string, id: string) {
  return `${prefix}:${id}:data`;
}
function statusKey(prefix: string, id: string) {
  return `${prefix}:${id}:status`;
}
function requestChannel(prefix: string, id: string) {
  return `${prefix}:${id}:req`;
}
function listenerChannel(prefix: string, listenerId: string) {
  return `${prefix}:l:${listenerId}`;
}

// ============================================================================
// Subscriber message dispatch
// ============================================================================

const dispatchMaps = new WeakMap<Redis, Map<string, (message: string) => void>>();

function getDispatchMap(subscriber: Redis): Map<string, (message: string) => void> {
  let map = dispatchMaps.get(subscriber);
  if (!map) {
    map = new Map();
    dispatchMaps.set(subscriber, map);
    subscriber.on("message", (channel: string, message: string) => {
      map!.get(channel)?.(message);
    });
  }
  return map;
}

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_KEY_PREFIX = "zapvol:rs";
const DEFAULT_RETENTION_SEC = 300;
const DONE_SIGNAL = "";
const RESUME_TIMEOUT_MS = 10_000;

// ============================================================================
// Internal types
// ============================================================================

interface Listener {
  channel: string;
  chain: Promise<void>;
  dead: boolean;
}

interface WriterState {
  listeners: Listener[];
  done: boolean;
}

// ============================================================================
// Public API
// ============================================================================

export function createResumableStreamContext(options: ResumableStreamOptions): ResumableStreamContext {
  const { publisher, subscriber } = options.redis;
  const prefix = options.keyPrefix ?? DEFAULT_KEY_PREFIX;
  const ttl = options.retentionSec ?? DEFAULT_RETENTION_SEC;
  const waitUntil = options.waitUntil ?? ((p: Promise<unknown>) => void p.catch(() => {}));
  const dispatch = getDispatchMap(subscriber);

  return {
    async saveStream(streamId, makeStream) {
      const dk = dataKey(prefix, streamId);
      const sk = statusKey(prefix, streamId);
      const reqCh = requestChannel(prefix, streamId);

      await publisher.set(sk, "active", "EX", ttl);

      const state: WriterState = { listeners: [], done: false };

      // Listen for resumer connection requests
      dispatch.set(reqCh, (raw: string) => {
        try {
          const { listenerId } = JSON.parse(raw) as { listenerId: string };
          const lch = listenerChannel(prefix, listenerId);

          const historyChain = publisher
            .get(dk)
            .then(async (history) => {
              if (history) await publisher.publish(lch, history);
              if (state.done) await publisher.publish(lch, DONE_SIGNAL);
            })
            .catch((e) => log.error("history_send_error", { error: e }));

          state.listeners.push({ channel: lch, chain: historyChain, dead: false });
        } catch (e) {
          log.error("malformed_resume_request", { error: e });
        }
      });
      await subscriber.subscribe(reqCh);

      // Consume source stream (fire-and-forget)
      const source = makeStream();
      waitUntil(
        consumeAndBroadcast(publisher, dk, sk, source, ttl, state).finally(() => {
          dispatch.delete(reqCh);
          subscriber.unsubscribe(reqCh).catch(() => {});
        }),
      );
    },

    async resumeStream(streamId) {
      const sk = statusKey(prefix, streamId);
      const status = await publisher.get(sk);
      if (!status) return undefined;
      if (status === "done") return null;

      return connectToWriter(publisher, subscriber, dispatch, prefix, streamId, sk);
    },

    async getStreamStatus(streamId) {
      const status = await publisher.get(statusKey(prefix, streamId));
      if (!status) return "not_found" as ResumableStreamStatus;
      return status as ResumableStreamStatus;
    },
  };
}

// ============================================================================
// Writer: consume source stream → Redis APPEND + per-listener Promise chain broadcast
// ============================================================================

async function consumeAndBroadcast(
  publisher: Redis,
  dk: string,
  sk: string,
  source: ReadableStream<string>,
  ttl: number,
  state: WriterState,
): Promise<void> {
  const reader = source.getReader();
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      await publisher.append(dk, value);

      for (const listener of state.listeners) {
        if (listener.dead) continue;
        listener.chain = listener.chain.then(() => publisher.publish(listener.channel, value).then(() => {}));
      }
      await Promise.all(state.listeners.map((l) => l.chain));

      totalBytes += value.length;
    }
  } catch (error) {
    log.error("source_stream_read_error", { error });
  } finally {
    state.done = true;
    await publisher.set(sk, "done", "EX", ttl);
    await publisher.expire(dk, ttl);

    for (const listener of state.listeners) {
      if (listener.dead) continue;
      listener.chain = listener.chain.then(() => publisher.publish(listener.channel, DONE_SIGNAL).then(() => {}));
    }
    await Promise.all(state.listeners.map((l) => l.chain)).catch(() => {});

    log.debug("stream.finished", { totalBytes });
  }
}

// ============================================================================
// Resumer: subscribe to private channel → send connection request → receive data
// ============================================================================

function connectToWriter(
  publisher: Redis,
  subscriber: Redis,
  dispatch: Map<string, (message: string) => void>,
  prefix: string,
  streamId: string,
  sk: string,
): Promise<ReadableStream<string> | null | undefined> {
  const listenerId = crypto.randomUUID();
  const lch = listenerChannel(prefix, listenerId);
  const reqCh = requestChannel(prefix, streamId);

  return new Promise((resolve, reject) => {
    let resolved = false;

    const cleanup = () => {
      dispatch.delete(lch);
      subscriber.unsubscribe(lch).catch(() => {});
    };

    const timeout = setTimeout(() => {
      cleanup();
      publisher
        .get(sk)
        .then((s) => resolve(s === "done" ? null : undefined))
        .catch(reject);
    }, RESUME_TIMEOUT_MS);

    const stream = new ReadableStream<string>({
      async start(controller) {
        try {
          dispatch.set(lch, (message: string) => {
            if (!resolved) {
              clearTimeout(timeout);
              resolved = true;
              resolve(stream);
            }

            if (message === DONE_SIGNAL) {
              try {
                controller.close();
              } catch {
                /* already closed */
              }
              cleanup();
              return;
            }

            try {
              controller.enqueue(message);
            } catch {
              cleanup();
            }
          });
          await subscriber.subscribe(lch);

          await publisher.publish(reqCh, JSON.stringify({ listenerId }));
        } catch (e) {
          clearTimeout(timeout);
          cleanup();
          reject(e);
        }
      },
      cancel() {
        if (!resolved) {
          clearTimeout(timeout);
          resolved = true;
          resolve(undefined);
        }
        cleanup();
      },
    });
  });
}
