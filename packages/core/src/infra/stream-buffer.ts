/**
 * Stream buffer — enables stream resume after disconnect.
 *
 * The buffer decouples the PRODUCER (the agent turn draining chunks) from the
 * CONSUMER (an HTTP/SSE response). A client disconnect just drops a consumer; the
 * producer keeps writing into the buffer, so a reconnect replays from it. Three
 * implementations, picked by how far the buffer must outlive a disconnect:
 *   - Redis (server)  — survives across processes / nodes (worker produces, any API
 *     node replays). See apps/server/src/infra/redis-stream-buffer.ts.
 *   - in-memory (desktop) — survives a RENDERER disconnect (reload / navigate / dock
 *     close) within one live main process. A single desktop process can't outlive
 *     its own crash, and a crashed process kills the in-memory agent loop too, so
 *     file/SQLite durability would only replay a frozen half-answer — not worth it.
 *   - no-op — resume disabled (dev without Redis).
 */

export type StreamStatus = "active" | "done" | "not_found";

export interface StreamBuffer {
  /**
   * Clear any prior run's buffered stream under this id. Call synchronously at
   * turn start (before a consumer reads) so a reused key (task streams key on
   * taskId across turns) can't replay the previous turn's chunks into the new one.
   */
  reset(taskId: string): Promise<void>;
  /** Drain the factory's stream into durable storage (fire-and-forget); resets any prior run under this id. */
  save(taskId: string, streamFactory: () => ReadableStream<string>): Promise<void>;
  /** Awaited production: drains `source` fully into storage; resolves when the terminal is written. Used by the job runner so the job completes exactly when the agent stream ends. */
  produce(taskId: string, source: ReadableStream<string>): Promise<void>;
  /** Unconditional read from the start — used by the producer's own response (pure model: execute reads what it wrote). */
  read(taskId: string): ReadableStream<string>;
  /** Classified read for reconnects: `undefined` = not_found, `null` = already done (→ 204), else the replay stream. */
  resume(taskId: string): Promise<ReadableStream<string> | null | undefined>;
  getStatus(taskId: string): Promise<StreamStatus>;
}

export function createNoOpStreamBuffer(): StreamBuffer {
  return {
    async reset() {},
    async save() {},
    async produce() {},
    read() {
      return new ReadableStream<string>({
        start(controller) {
          controller.close();
        },
      });
    },
    async resume() {
      return undefined;
    },
    async getStatus() {
      return "not_found";
    },
  };
}

// ============================================================================
// In-memory implementation (desktop / single-process)
// ============================================================================

/** Per-turn buffer: the chunk log + live subscribers + terminal flag. */
interface StreamBucket {
  chunks: string[];
  done: boolean;
  /** Live consumers. `null` signals the terminal (producer finished). */
  subscribers: Set<(chunk: string | null) => void>;
  /** Post-completion retention timer — dropped early on the next turn's reset. */
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

export interface InMemoryStreamBufferOptions {
  /** How long a completed turn's buffer stays replayable for late reconnects. */
  retentionMs?: number;
}

/**
 * In-memory StreamBuffer for a single live process (desktop main).
 *
 * Producer and consumers attach to the SAME per-taskId bucket (get-or-create), so
 * order is race-free without ids/pub-sub: JS is single-threaded, and a consumer's
 * `read` replays the current chunk log and registers its live subscriber in ONE
 * synchronous block — nothing the producer pushes can slip between replay and
 * subscribe. Buckets are keyed by taskId and reused across turns, so a new turn must
 * `reset` first (mirrors the server, whose consumer would otherwise replay the prior
 * turn's chunks). A completed bucket lingers `retentionMs` for late reconnects.
 */
export function createInMemoryStreamBuffer(options?: InMemoryStreamBufferOptions): StreamBuffer {
  const retentionMs = options?.retentionMs ?? 60_000;
  const buckets = new Map<string, StreamBucket>();

  function getOrCreate(taskId: string): StreamBucket {
    let bucket = buckets.get(taskId);
    if (!bucket) {
      bucket = { chunks: [], done: false, subscribers: new Set() };
      buckets.set(taskId, bucket);
    }
    return bucket;
  }

  function drop(taskId: string): void {
    const bucket = buckets.get(taskId);
    if (bucket?.cleanupTimer) clearTimeout(bucket.cleanupTimer);
    buckets.delete(taskId);
  }

  async function produceInternal(taskId: string, source: ReadableStream<string>): Promise<void> {
    const bucket = getOrCreate(taskId);
    const reader = source.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bucket.chunks.push(value);
        for (const cb of bucket.subscribers) cb(value);
      }
    } finally {
      reader.releaseLock();
      bucket.done = true;
      for (const cb of bucket.subscribers) cb(null); // terminal
      bucket.subscribers.clear();
      // Keep the completed log replayable for a short window, then self-drop.
      bucket.cleanupTimer = setTimeout(() => {
        if (buckets.get(taskId) === bucket) buckets.delete(taskId);
      }, retentionMs);
    }
  }

  /** A readable that replays the bucket's log, then streams live until terminal. */
  function makeReadable(bucket: StreamBucket): ReadableStream<string> {
    let subscriber: ((chunk: string | null) => void) | null = null;
    return new ReadableStream<string>({
      start(controller) {
        // Replay + subscribe in one synchronous block — no gap for a missed/dup chunk.
        for (const chunk of bucket.chunks) controller.enqueue(chunk);
        if (bucket.done) {
          controller.close();
          return;
        }
        subscriber = (chunk) => {
          if (chunk === null) {
            try {
              controller.close();
            } catch {
              /* already closed */
            }
            return;
          }
          controller.enqueue(chunk);
        };
        bucket.subscribers.add(subscriber);
      },
      cancel() {
        if (subscriber) bucket.subscribers.delete(subscriber);
      },
    });
  }

  return {
    async reset(taskId) {
      drop(taskId);
    },
    async save(taskId, streamFactory) {
      drop(taskId); // "resets any prior run under this id"
      void produceInternal(taskId, streamFactory());
    },
    async produce(taskId, source) {
      await produceInternal(taskId, source);
    },
    read(taskId) {
      return makeReadable(getOrCreate(taskId));
    },
    async resume(taskId) {
      const bucket = buckets.get(taskId);
      if (!bucket) return undefined; // not_found
      if (bucket.done) return null; // already done → 204, client refetches from DB
      return makeReadable(bucket);
    },
    async getStatus(taskId) {
      const bucket = buckets.get(taskId);
      if (!bucket) return "not_found";
      return bucket.done ? "done" : "active";
    },
  };
}
