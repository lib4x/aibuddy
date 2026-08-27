/** Transport and recovery layer for the task-runner core. */

import { createUIMessageStreamResponse } from "ai";

import type { ReceivedMessageInput, WsServerMessage } from "@aibuddy/common";
import type { JobQueue, Scenario, StreamStatus } from "@aibuddy/core";

import { clearAbortRequest, publishAbort } from "@/lib/abort-bus";
import { abortManager } from "@/lib/abort-manager";
import { createLogger } from "@/lib/logger";
import { withSseKeepalive } from "@/lib/sse-keepalive";
import type { AuthUser } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { jsonToChunks } from "@/infra/ui-chunk-codec";
import { buildTaskRunDeps, preflightTask, runTaskToStore, runTaskTurnAsUIStream } from "@/services/task-runner";

// Preserve the existing scope for compatible log filtering.
const log = createLogger("task-execution");

/**
 * Transport and recovery layer over the task-runner core — drives a task run out
 * to a client over SSE or WebSocket, aborts an in-flight run, and replays a
 * buffered stream after a reconnect. One instance per server, shared across routes.
 */
export interface TaskOrchestrator {
  /** Execute a task over SSE, using the Redis buffer when available. */
  execute(taskId: string, user: AuthUser, body: ReceivedMessageInput, scenario?: Scenario): Promise<Response>;
  /** Execute a task over WebSocket; clients refetch messages after reconnecting. */
  executeWs(
    taskId: string,
    userId: string,
    body: ReceivedMessageInput,
    send: (msg: WsServerMessage) => void,
  ): Promise<void>;
  /** Stop a task for both HTTP and WebSocket transports. */
  abort(userId: string, taskId: string): Promise<void>;
  /** Replay a buffered stream after a client reconnect; null when there is nothing to resume. */
  resumeStream(taskId: string): Promise<Response | null>;
  /** Current buffered-stream status for a task. */
  getStreamStatus(taskId: string): Promise<StreamStatus>;
}

export function createTaskOrchestrator(db: Database, jobQueue: JobQueue): TaskOrchestrator {
  const deps = buildTaskRunDeps(db, jobQueue);

  return {
    async execute(taskId: string, user: AuthUser, body: ReceivedMessageInput, scenario?: Scenario): Promise<Response> {
      const userId = user.id;
      const streamBuffer = getStreamBuffer();

      // Clear the previous turn's abort flag before preflight so a concurrent Stop
      // for this turn cannot be erased during preflight.
      await clearAbortRequest(taskId);

      // Keep validation and message persistence on the request path.
      await preflightTask(deps, taskId, userId, body);

      // Without Redis, run inline with no background execution or resume support.
      if (!streamBuffer) {
        const uiStream = await runTaskTurnAsUIStream(deps, taskId, userId, body, scenario);
        return withSseKeepalive(createUIMessageStreamResponse({ stream: uiStream }));
      }

      // Reset before reading to avoid replaying the previous turn's buffered chunks.
      await streamBuffer.reset(taskId);

      // Both worker and inline queues produce into the task's Redis stream.
      deps.jobQueue.enqueue("task.run", { taskId, userId, body, scenario }, () =>
        runTaskToStore(deps, { taskId, userId, body, scenario }),
      );

      // The live response and reconnect path share the same buffered stream.
      return withSseKeepalive(createUIMessageStreamResponse({ stream: jsonToChunks(streamBuffer.read(taskId)) }));
    },

    async executeWs(
      taskId: string,
      userId: string,
      body: ReceivedMessageInput,
      send: (msg: WsServerMessage) => void,
    ): Promise<void> {
      const uiStream = await runTaskTurnAsUIStream(deps, taskId, userId, body);
      const reader = uiStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          send({ type: "task:stream:frame", taskId, frame: value });
        }
        send({ type: "task:stream:end", taskId });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log.error("stream.ws_read_failed", { taskId, error: message });
        send({ type: "task:stream:error", taskId, code: "stream_error", message });
      } finally {
        reader.releaseLock();
      }
    },

    async abort(userId: string, taskId: string): Promise<void> {
      // Check ownership before exposing the task to either abort mechanism.
      await deps.taskService.abort(userId, taskId);
      // The run may be local or in a worker; both abort paths are idempotent.
      const signalDelivered = abortManager.abort(taskId);
      await publishAbort(taskId);

      // Notify immediately; a duplicate aborted event from finalization is harmless.
      wsHub.sendToUser(userId, {
        type: "task:event",
        taskId,
        kind: "aborted",
        finishReason: "abort",
      });

      log.info("task.abort_requested", { taskId, userId, signalDelivered });
    },

    async resumeStream(taskId: string): Promise<Response | null> {
      const streamBuffer = getStreamBuffer();
      if (!streamBuffer) return null;

      log.info("stream.resuming", { taskId });
      const chunks = await streamBuffer.resume(taskId);
      // Both completed and missing streams map to 204.
      if (!chunks) return null;
      return withSseKeepalive(createUIMessageStreamResponse({ stream: jsonToChunks(chunks) }));
    },

    async getStreamStatus(taskId: string): Promise<StreamStatus> {
      const streamBuffer = getStreamBuffer();
      if (!streamBuffer) return "not_found";
      return streamBuffer.getStatus(taskId);
    },
  };
}
