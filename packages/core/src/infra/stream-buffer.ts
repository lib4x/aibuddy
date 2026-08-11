/**
 * Stream buffer — enables stream resume after disconnect.
 *
 * Server: Redis-based stream buffering
 * Desktop: no-op (IPC doesn't disconnect)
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
