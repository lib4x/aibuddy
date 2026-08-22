/**
 * Task orchestrator — transport layer over the task-runner core.
 *
 * The agent execution core lives in `task-runner.ts` (`startTaskUiStream`),
 * decoupled from transport and host process. This orchestrator only chooses how
 * the resulting stream is delivered and recovered:
 *   - `execute`   → SSE: produce into the Redis stream buffer, respond by reading it back.
 *   - `executeWs` → WS: pipe each UIMessageChunk as a frame to a caller sender.
 *   - `resumeStream` / `getStreamStatus` → reconnect recovery from the buffer.
 *
 * Handles: Redis stream resume, abort delivery, wait_and_resume late-binding.
 */

import { createUIMessageStreamResponse } from "ai";

import type { ReceivedMessageInput, WsServerMessage } from "@aibuddy/common";
import type { JobQueue, RunScope, StreamStatus } from "@aibuddy/core";

import { clearAbortRequest, publishAbort } from "@/lib/abort-bus";
import { abortManager } from "@/lib/abort-manager";
import { createLogger } from "@/lib/logger";
import { withSseKeepalive } from "@/lib/sse-keepalive";
import type { AuthUser } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { jsonToChunks } from "@/infra/ui-chunk-codec";
import { buildTaskRunDeps, preflightTask, runTaskToStore, startTaskUiStream } from "@/services/task-runner";

// Keep the "task-execution" scope (unchanged from before the task-runner split)
// so existing log filters keyed on it still match the transport-layer events.
const log = createLogger("task-execution");

export function createTaskOrchestrator(db: Database, jobQueue: JobQueue) {
  const deps = buildTaskRunDeps(db, jobQueue);

  return {
    /**
     * Execute a streaming AI response for a task over HTTP/SSE.
     * Produces into the Redis stream buffer, then responds by reading it back —
     * so the live response and a reconnect share one read core.
     */
    async execute(
      taskId: string,
      user: AuthUser,
      body: ReceivedMessageInput,
      runScope?: RunScope,
    ): Promise<Response> {
      const userId = user.id;
      const streamBuffer = getStreamBuffer();

      // Drop any stale durable abort flag from a PREVIOUS turn — and do it FIRST,
      // before preflight's DB round-trips. This POST /messages is sent before the
      // user can hit Stop, so clearing at the very top guarantees a same-turn
      // Stop's `publishAbort` lands AFTER the clear and survives to be honored at
      // run start. Clearing after preflight left a window (the whole preflight
      // duration = the client's "submitting" phase) where a Stop racing in got its
      // flag wiped, silently losing the cancellation and running the turn to end.
      await clearAbortRequest(taskId);

      // Pre-flight synchronously on the request path (both transports): ownership /
      // credit errors surface as proper HTTP 4xx, AND the inbound message is
      // persisted here so a job that's enqueued but never runs can't lose the turn.
      await preflightTask(deps, taskId, userId, body);

      // No Redis (dev/desktop without REDIS_URL) — run inline in this process and
      // stream directly. No store, no background, no resume (unchanged fallback).
      if (!streamBuffer) {
        const uiStream = await startTaskUiStream(deps, taskId, userId, body, runScope);
        return withSseKeepalive(createUIMessageStreamResponse({ stream: uiStream }));
      }

      // Reset the previous turn's buffered stream BEFORE returning the consumer.
      // Task streams key on taskId across turns, and this consumer would otherwise
      // backfill the prior turn's (still-within-TTL) chunks — replaying the last
      // answer into this turn. The producer's own reset runs too late (in the
      // worker, after the consumer has already read).
      await streamBuffer.reset(taskId);

      // Enqueue the agent run: BullMQ → worker (true background), inline → this
      // process. Both produce into the Redis stream buffer keyed by taskId.
      deps.jobQueue.enqueue("task.run", { taskId, userId, body, runScope }, () =>
        runTaskToStore(deps, { taskId, userId, body, runScope }),
      );

      // Respond by reading the buffer back — identical to the reconnect path
      // (`resumeStream`), independent of where the producer runs.
      return withSseKeepalive(createUIMessageStreamResponse({ stream: jsonToChunks(streamBuffer.read(taskId)) }));
    },

    /**
     * Execute a streaming AI response for a task over WebSocket.
     * Pipes each UIMessageChunk as a `task:stream:frame` WS message to the caller-provided sender.
     *
     * No Redis resume — WS clients reconnect and refetch messages on drop.
     */
    async executeWs(
      taskId: string,
      userId: string,
      body: ReceivedMessageInput,
      send: (msg: WsServerMessage) => void,
    ): Promise<void> {
      const uiStream = await startTaskUiStream(deps, taskId, userId, body);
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

    /**
     * Real Stop — marks the task inactive AND aborts the in-process agent.
     *
     * Ordered deliberately:
     * 1. `taskService.abort` runs ownership check + persists `isActive=false`.
     * Throws on unauthorized access, preventing an attacker from enumerating
     * taskIds to cancel other users' runs.
     * 2. `abortManager.abort(taskId)` fires the AbortSignal wired into the active
     * `agentLoop`, interrupting the LLM request at its next await point.
     *
     * Used by both HTTP `/abort` and WS `task:stream:abort` so Stop behaves identically
     * across transports.
     */
    async abort(userId: string, taskId: string): Promise<void> {
      await deps.taskService.abort(userId, taskId);
      // In-process (inline mode / no-Redis) and cross-process (worker) — the run
      // may be here or in a worker, so fire both; aborting is idempotent.
      const signalDelivered = abortManager.abort(taskId);
      await publishAbort(taskId);

      // 立即推 WS,即使 agent 仍在 winding down ——
      // (流式 onFinish 时 finalizeExecution 也会推一次 kind=aborted,等价 no-op:
      // 客户端只是多 invalidate 一次 list,因为 aborted 不弹 toast,无副作用。)
      wsHub.sendToUser(userId, {
        type: "task:event",
        taskId,
        kind: "aborted",
        finishReason: "abort",
      });

      log.info("task.abort_requested", { taskId, userId, signalDelivered });
    },

    // wait_and_resume is wired directly in task-runner via the injected schedule
    // service (built from db + the scheduling queue), so there is no late-binding
    // hook here anymore — it works in the API and the worker alike.

    // ── Stream recovery ──

    async resumeStream(taskId: string): Promise<Response | null> {
      const streamBuffer = getStreamBuffer();
      if (!streamBuffer) return null;

      log.info("stream.resuming", { taskId });
      const chunks = await streamBuffer.resume(taskId);
      // null (done) / undefined (not_found) → caller returns 204.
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

export type TaskOrchestrator = ReturnType<typeof createTaskOrchestrator>;
