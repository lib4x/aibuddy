/**
 * Desktop agent execution — the DESKTOP host of the shared core turn engine.
 *
 * The transport-neutral turn body (sandbox → context → agent loop → finalize) lives
 * in core's `runTaskTurn`, shared verbatim with the server. This module injects the
 * desktop subset of ports (in-memory lock + abort, inline job queue; no credit /
 * subagents / knowledge / schedule / upload staging).
 *
 * **Resume model (mirrors the server, in-memory instead of Redis).** The turn's
 * PRODUCER is decoupled from the request: `runTaskStream` starts the agent draining
 * into an in-memory `StreamBuffer` and returns a *consumer* of that buffer. So a
 * renderer disconnect (reload / navigate away / dock close) just drops the consumer —
 * the turn keeps running, and a reconnect replays via `resumeStream`. This is why a
 * client disconnect no longer aborts the turn (it did in the old coupled model);
 * stopping is now explicit via `abort`, and the loopback exposes it as a route.
 *
 * Entry points:
 *  - `runTaskStream` — SSE `Response` for `POST /api/tasks/:id/messages`.
 *  - `resumeStream` / `getStreamStatus` — the reconnect path (`GET .../stream`, and the
 *    `streamStatus` the client polls to decide whether to resume).
 *  - `abort` — stop the in-flight turn (explicit user Stop).
 *  - `runInBackground` — schedule fires; drains into the buffer too, so opening the
 *    task mid-fire can still attach and stream.
 */

import { createUIMessageStreamResponse } from "ai";

import type { ReceivedMessageInput } from "@aibuddy/common";
import {
  chunksToJson,
  createInlineJobQueue,
  createInMemoryAbortRegistry,
  createInMemoryStreamBuffer,
  createInMemoryTaskLock,
  initToolRegistry,
  jsonToChunks,
  runTaskTurn,
  type AgentConfigService,
  type DeliveryService,
  type RunTaskTurnDeps,
  type StreamStatus,
  type TaskService,
  type TitleService,
} from "@aibuddy/core";
import { describeError } from "@aibuddy/errors";
import type { Logger } from "@aibuddy/logger";

import type { DesktopDatabase } from "../db";
import { createTaskCompactionSnapshotRepository } from "../repositories/task-compaction-snapshot-repository";
import { createTaskToolCompactionRepository } from "../repositories/task-tool-compaction-repository";

const LOCAL_USER = "local-user";

let toolsRegistered = false;
function ensureToolsRegistered() {
  if (toolsRegistered) return;
  initToolRegistry();
  toolsRegistered = true;
}

export interface DesktopTaskStreamer {
  /** Start a task turn (draining into the buffer) and return an SSE consumer Response. */
  runTaskStream(taskId: string, body: ReceivedMessageInput): Promise<Response>;
  /** Replay a still-running turn's buffered stream after a reconnect; null when nothing to resume. */
  resumeStream(taskId: string): Promise<Response | null>;
  /** Buffered-stream status — the client polls this to decide whether to resume. */
  getStreamStatus(taskId: string): Promise<StreamStatus>;
  /** Stop the in-flight turn for a task (explicit user Stop). */
  abort(taskId: string): void;
  /** Run a task turn to completion, draining into the buffer — for schedule fires. */
  runInBackground(taskId: string, body: ReceivedMessageInput): Promise<void>;
}

export function createDesktopTaskStreamer(
  taskService: TaskService,
  titleService: TitleService,
  agentConfigService: AgentConfigService,
  deliveryService: DeliveryService,
  log: Logger,
  db: DesktopDatabase,
): DesktopTaskStreamer {
  ensureToolsRegistered();

  // In-memory resume buffer (single live process). Decouples the producing turn from
  // the consuming response so a renderer disconnect doesn't end the run.
  const streamBuffer = createInMemoryStreamBuffer();

  // Desktop ports: single-process, so lock + abort are in-memory; the job queue runs
  // inline (no Redis). `abortRegistry` is the abort handle: explicit Stop aborts the
  // in-flight turn via `abortRegistry.get(taskId)` (no longer driven by disconnect).
  const abortRegistry = createInMemoryAbortRegistry();
  const runDeps: RunTaskTurnDeps = {
    taskService,
    titleService,
    agentConfigService,
    jobQueue: createInlineJobQueue(log),
    control: {
      taskLock: createInMemoryTaskLock(),
      abortRegistry,
    },
    policy: {
      // Desktop is BYOK + single-user — full ("ultra") capability, not a tier.
      resolveTier: async () => "ultra",
    },
    context: {
      compactionRepos: {
        toolCompactionRepo: createTaskToolCompactionRepository(db),
        snapshotRepo: createTaskCompactionSnapshotRepository(db),
      },
    },
    // Delivery is the only tool-capability desktop wires; knowledge / workbench /
    // schedule are server-only and intentionally omitted (their tools self-omit).
    capabilities: { deliveryService },
    // Optional server-only features (credit, MCP, subagents, upload staging, WS
    // events, remote abort) and their toggles are intentionally omitted on desktop.
    log,
  };

  // Persist the inbound message (desktop preflight; idempotent by message.id) then run the turn.
  async function startTurn(taskId: string, body: ReceivedMessageInput) {
    const taskDetail = await taskService.get(LOCAL_USER, taskId);
    await taskService.saveReceivedMessage(taskId, body, taskDetail.messageCount);
    return runTaskTurn(runDeps, { taskId, userId: LOCAL_USER, body });
  }

  // Reset the task's buffer (task keys are reused across turns), start the turn, and
  // drain it into the buffer fire-and-forget. The main-process event loop keeps the
  // producer alive independent of any consumer, so the response reader below (and any
  // later resume) is just a subscriber to what the producer writes.
  async function beginProduction(taskId: string, body: ReceivedMessageInput): Promise<void> {
    await streamBuffer.reset(taskId);
    const uiStream = await startTurn(taskId, body);
    void streamBuffer
      .produce(taskId, chunksToJson(uiStream))
      .catch((error) => log.error("agent.production_failed", { taskId, err: describeError(error) }));
  }

  return {
    async runTaskStream(taskId, body) {
      await beginProduction(taskId, body);
      return createUIMessageStreamResponse({ stream: jsonToChunks(streamBuffer.read(taskId)) });
    },

    async resumeStream(taskId) {
      const chunks = await streamBuffer.resume(taskId);
      // not_found / already-done → null (loopback maps to 204; client refetches from DB).
      if (!chunks) return null;
      return createUIMessageStreamResponse({ stream: jsonToChunks(chunks) });
    },

    getStreamStatus(taskId) {
      return streamBuffer.getStatus(taskId);
    },

    abort(taskId) {
      abortRegistry.get(taskId)?.abort();
    },

    async runInBackground(taskId, body) {
      try {
        await streamBuffer.reset(taskId);
        const uiStream = await startTurn(taskId, body);
        // Await the buffered production so the schedule fire resolves at the terminal;
        // routing through the buffer lets an opened task attach + stream mid-fire.
        await streamBuffer.produce(taskId, chunksToJson(uiStream));
      } catch (error) {
        log.error("agent.background_run_failed", { taskId, err: describeError(error) });
      }
    },
  };
}
