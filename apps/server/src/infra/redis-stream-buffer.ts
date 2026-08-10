/**
 * StreamBuffer — Redis Stream (durable history) + pub/sub (live push).
 *
 * Delivery is event-driven PUSH: the producer PUBLISHes each chunk the instant it
 * XADDs it; consumers receive it via SUBSCRIBE. No polling, no self-paced batching
 * — live delivery keeps the LLM's natural token cadence (same model as WS/wsHub).
 * The Redis Stream is the durable history a (re)connecting consumer backfills from.
 *
 * A consumer self-coordinates the history<->live boundary (no writer handshake, so
 * it works when the producer — a worker — starts AFTER the consumer):
 *   1. SUBSCRIBE first (await it, and buffer live pushes) — nothing published after
 *      the backfill snapshot can be missed.
 *   2. XRANGE-backfill history; track the last id emitted.
 *   3. Flush buffered pushes with id > lastId (dedup), then stream live.
 * Redis stream ids are monotonic, so the three phases are id-contiguous → no gap,
 * no overlap, no dedup table (what the old per-listener promise chain guaranteed,
 * done consumer-side via ids). Correctness rests on: producer XADDs before it
 * PUBLISHes (the id comes from XADD), and the consumer SUBSCRIBEs before it XRANGEs.
 *
 * One shared subscriber connection multiplexes every channel via a dispatch map,
 * so there is no per-stream dedicated connection (unlike blocking XREAD).
 *
 * Memory bounds: one stream = one assistant turn's chunks (never cross-turn;
 * `produce` DELs the key first). Each write refreshes a grace TTL so a live
 * long-horizon turn stays alive; the terminal write drops it to the retention
 * window; a crashed producer (no terminal) self-expires via the grace TTL.
 */

import type { StreamBuffer, StreamStatus } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import { getRedisClients, type RedisClients } from "@/lib/redis";

const log = createLogger("redis-stream-buffer");

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_KEY_PREFIX = "aibuddy:rs";
/** Retention after the stream completes — window for late reconnects to backfill. */
const RETENTION_TTL_SEC = 300;
/** Grace TTL refreshed on every write — a crashed producer self-expires within it. */
const GRACE_TTL_SEC = 600;
/**
 * If a live consumer subscribes but the producer never shows up (key never
 * created — worker down / job jammed) within this window, it stops waiting.
 * Cleared as soon as anything is emitted.
 */
const INITIAL_WAIT_CAP_MS = 120_000;

const DATA_FIELD = "d";
const END_FIELD = "end";

// ============================================================================
// Helpers
// ============================================================================

type StreamEntry = [id: string, fields: string[]];

/** Live-push payload: `{ id, d }` for a chunk, `{ id, end }` for the terminal. */
interface PushMsg {
  id: string;
  d?: string;
  end?: boolean;
}

function fieldValue(fields: string[], name: string): string | undefined {
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === name) return fields[i + 1];
  }
  return undefined;
}

function isTerminalFields(fields: string[]): boolean {
  return fieldValue(fields, END_FIELD) !== undefined;
}

/** Compare monotonic stream ids of the form "<ms>-<seq>". */
function idGt(a: string, b: string): boolean {
  const dash = a.indexOf("-");
  const dashB = b.indexOf("-");
  const am = Number(a.slice(0, dash));
  const bm = Number(b.slice(0, dashB));
  if (am !== bm) return am > bm;
  return Number(a.slice(dash + 1)) > Number(b.slice(dashB + 1));
}

// ============================================================================
// Factory
// ============================================================================

export interface RedisStreamBufferOptions {
  keyPrefix?: string;
}

export function createRedisStreamBuffer(redis: RedisClients, options?: RedisStreamBufferOptions): StreamBuffer {
  const publisher = redis.publisher;
  const subscriber = redis.subscriber;
  const prefix = options?.keyPrefix ?? DEFAULT_KEY_PREFIX;

  const keyFor = (id: string) => `${prefix}:${id}`;
  const channelFor = (id: string) => `${prefix}:${id}:ch`;

  /** Delete a stream key, swallowing failures — a DEL blip must never reject the caller. */
  async function resetKey(key: string): Promise<void> {
    try {
      await publisher.del(key);
    } catch (error) {
      log.error("stream.reset_failed", { key, error });
    }
  }

  // ── Shared subscriber dispatch — one connection multiplexes all channels ──

  const channelSubs = new Map<string, Set<(msg: string) => void>>();
  let listenerInstalled = false;

  function ensureListener(): void {
    if (listenerInstalled) return;
    listenerInstalled = true;
    subscriber.on("message", (channel: string, message: string) => {
      const subs = channelSubs.get(channel);
      if (subs) for (const cb of subs) cb(message);
    });
  }

  /** Subscribe `cb` to a channel; awaits the SUBSCRIBE so it's active on return. Returns unsubscribe. */
  async function subscribeChannel(channel: string, cb: (msg: string) => void): Promise<() => void> {
    ensureListener();
    let set = channelSubs.get(channel);
    if (!set) {
      set = new Set();
      channelSubs.set(channel, set);
      set.add(cb); // register before awaiting so no message in the SUBSCRIBE window is dropped
      await subscriber.subscribe(channel);
    } else {
      set.add(cb);
    }
    return () => {
      const s = channelSubs.get(channel);
      if (!s) return;
      s.delete(cb);
      if (s.size === 0) {
        channelSubs.delete(channel);
        void subscriber.unsubscribe(channel).catch(() => {});
      }
    };
  }

  // ── Producer: XADD (history) + PUBLISH (live) per chunk ──

  async function produceInternal(streamId: string, source: ReadableStream<string>): Promise<void> {
    const key = keyFor(streamId);
    const channel = channelFor(streamId);

    // Reset any prior turn's stream under this key (task keys are reused across turns).
    await resetKey(key);

    const reader = source.getReader();
    // Client-generated monotonic ids (`<baseMs>-<seq>`): lets XADD + PUBLISH share
    // ONE pipeline (PUBLISH no longer waits for XADD to return the id), and lets us
    // fire-and-forget that pipeline so the drain never blocks on Redis. Ids are
    // strictly increasing (fixed baseMs, incrementing seq), which the consumer's
    // dedup relies on. Safe because the LLM (~tens of ms/chunk) is far slower than
    // Redis (~0.5ms), so writes never back up on the connection.
    const baseMs = Date.now();
    let seq = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const id = `${baseMs}-${seq++}`;
        // Fire-and-forget. Commands execute in order on this connection (xadd before
        // publish; this chunk before the terminal below), so ordering + the awaited
        // terminal barrier still guarantee the consumer sees everything, in order.
        void publisher
          .pipeline()
          .xadd(key, id, DATA_FIELD, value)
          .publish(channel, JSON.stringify({ id, d: value } satisfies PushMsg))
          .expire(key, GRACE_TTL_SEC)
          .exec()
          .catch((error) => log.error("stream.write_error", { key, error }));
      }
    } catch (error) {
      log.error("stream.write_error", { key, error });
    } finally {
      try {
        const id = `${baseMs}-${seq++}`;
        // Awaited terminal — barrier: its completion implies all prior fire-and-forget
        // writes on this connection have flushed (in-order execution).
        await publisher
          .pipeline()
          .xadd(key, id, END_FIELD, "1")
          .publish(channel, JSON.stringify({ id, end: true } satisfies PushMsg))
          .expire(key, RETENTION_TTL_SEC)
          .exec();
      } catch (error) {
        log.error("stream.terminal_write_failed", { key, error });
      }
    }
  }

  // ── Consumer: subscribe-first + backfill + flush + live push ──

  function makeReadable(streamId: string): ReadableStream<string> {
    const key = keyFor(streamId);
    const channel = channelFor(streamId);

    let controller: ReadableStreamDefaultController<string> | null = null;
    let closed = false;
    let backfilled = false;
    let sawAny = false;
    let lastId = "0-0";
    const pending: PushMsg[] = []; // pushes received before backfill completes
    let unsub = () => {};
    let guard: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (guard) clearTimeout(guard);
      unsub();
      try {
        controller?.close();
      } catch {
        /* already closed */
      }
    };

    const emitData = (id: string, value: string) => {
      if (!idGt(id, lastId)) return; // already covered by backfill — dedup
      controller?.enqueue(value);
      lastId = id;
      sawAny = true;
    };

    const onPush = (raw: string) => {
      if (closed) return;
      let msg: PushMsg;
      try {
        msg = JSON.parse(raw) as PushMsg;
      } catch {
        return;
      }
      if (!backfilled) {
        pending.push(msg); // buffer until backfill done, to preserve order
        return;
      }
      if (msg.end) {
        finish();
        return;
      }
      if (msg.d !== undefined) emitData(msg.id, msg.d);
    };

    return new ReadableStream<string>({
      async start(c) {
        controller = c;
        try {
          // 1. Subscribe FIRST (awaited): anything produced after the backfill
          //    snapshot is guaranteed to reach `onPush`.
          unsub = await subscribeChannel(channel, onPush);
          if (closed) return;

          // Producer-never-showed guard (live reads only bite this; resumes reach
          // here only when the key already exists).
          guard = setTimeout(() => {
            if (closed || sawAny) return;
            void publisher.exists(key).then((exists) => {
              if (!exists && !sawAny && !closed) finish();
            });
          }, INITIAL_WAIT_CAP_MS);

          // 2. Backfill history from the start.
          const entries = (await publisher.xrange(key, "-", "+")) as StreamEntry[];
          if (closed) return;
          for (const [id, fields] of entries) {
            if (isTerminalFields(fields)) {
              finish();
              return;
            }
            const v = fieldValue(fields, DATA_FIELD);
            if (v !== undefined) {
              controller.enqueue(v);
              lastId = id;
              sawAny = true;
            }
          }
          backfilled = true;

          // 3. Flush pushes buffered during backfill (id > lastId), then live pushes
          //    flow directly through `onPush`.
          for (const msg of pending) {
            if (closed) return;
            if (msg.end) {
              finish();
              return;
            }
            if (msg.d !== undefined) emitData(msg.id, msg.d);
          }
          pending.length = 0;
        } catch (error) {
          log.error("stream.read_error", { key, error });
          finish();
        }
      },
      cancel() {
        finish();
      },
    });
  }

  /** Peek the last entry to classify active vs done. */
  async function peekStatus(key: string): Promise<StreamStatus> {
    const exists = await publisher.exists(key);
    if (!exists) return "not_found";
    const last = (await publisher.xrevrange(key, "+", "-", "COUNT", 1)) as StreamEntry[];
    if (last.length > 0 && isTerminalFields(last[0][1])) return "done";
    return "active";
  }

  return {
    async reset(taskId) {
      // Turn-start reset (task keys are reused across turns): wipe any prior run
      // so a new turn's consumer can't backfill the previous turn's chunks. Called
      // synchronously by execute BEFORE the consumer reads — the producer's own
      // reset runs too late (in the worker, after the consumer already backfilled).
      try {
        await publisher.del(keyFor(taskId));
      } catch (error) {
        log.error("stream.reset_failed", { key: keyFor(taskId), error });
      }
    },

    async save(taskId, streamFactory) {
      // Fire-and-forget production (chat tee side-buffer). Node's process outlives
      // the request, so the background promise keeps producing.
      void produceInternal(taskId, streamFactory());
    },

    async produce(taskId, source) {
      // Awaited production — the task-run job resolves exactly when the agent
      // stream ends (terminal written), so BullMQ marks the job complete then.
      await produceInternal(taskId, source);
    },

    read(taskId) {
      // Unconditional: subscribe + backfill-from-start + live. Tolerates a
      // not-yet-created stream (producer/worker still starting).
      return makeReadable(taskId);
    },

    async resume(taskId) {
      const status = await peekStatus(keyFor(taskId));
      if (status === "not_found") return undefined;
      if (status === "done") return null; // AI SDK resume protocol → 204, client refetches from DB
      return makeReadable(taskId);
    },

    async getStatus(taskId) {
      return peekStatus(keyFor(taskId));
    },
  };
}

// ============================================================================
// Shared singleton — one buffer per process, or null when Redis is absent.
// ============================================================================

let instance: StreamBuffer | null = null;

/** The process-wide stream buffer, or null in dev/desktop without REDIS_URL. */
export function getStreamBuffer(): StreamBuffer | null {
  const redis = getRedisClients();
  if (!redis) return null;
  if (!instance) instance = createRedisStreamBuffer(redis);
  return instance;
}
