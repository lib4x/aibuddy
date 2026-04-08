/**
 * Stream buffer — enables stream resume after disconnect.
 *
 * Server: Redis-based stream buffering
 * Desktop: no-op (IPC doesn't disconnect)
 */

export type StreamStatus = "active" | "done" | "not_found";

export interface StreamBuffer {
  save(taskId: string, streamFactory: () => ReadableStream<string>): Promise<void>;
  resume(taskId: string): Promise<ReadableStream<string> | null | undefined>;
  getStatus(taskId: string): Promise<StreamStatus>;
}

export function createNoOpStreamBuffer(): StreamBuffer {
  return {
    async save() {},
    async resume() {
      return undefined;
    },
    async getStatus() {
      return "not_found";
    },
  };
}
