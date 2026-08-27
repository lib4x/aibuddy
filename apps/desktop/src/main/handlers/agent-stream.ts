/**
 * Desktop agent execution — the DESKTOP host of the shared core turn engine.
 *
 * The transport-neutral turn body (sandbox → context → agent loop → finalize) lives
 * in core's `runTaskTurn`, shared verbatim with the server. This module injects the
 * desktop subset of ports (in-memory lock + abort, inline job queue; no credit /
 * subagents / knowledge / schedule / upload staging) and exposes two entry points:
 *
 *  - `runTaskStream` — returns the SSE `Response` for the loopback
 *    `POST /api/tasks/:id/messages` route; the renderer consumes it exactly like web.
 *  - `runInBackground` — runs a turn to completion, draining the stream itself, for
 *    schedule fires (nothing on the client consumes them).
 *
 * Replaces the old `agent:run` / `agent:abort` IPC handlers: streaming now travels
 * over the loopback HTTP layer, not Electron IPC.
 */

import { createUIMessageStreamResponse } from "ai";

import type { ReceivedMessageInput } from "@aibuddy/common";
import {
  createInlineJobQueue,
  createInMemoryAbortRegistry,
  createInMemoryTaskLock,
  initToolRegistry,
  runTaskTurn,
  type AgentConfigService,
  type DeliveryService,
  type RunTaskTurnDeps,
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
  /** Run a task turn and return the SSE Response (loopback POST /api/tasks/:id/messages). */
  runTaskStream(taskId: string, body: ReceivedMessageInput, abortSignal?: AbortSignal): Promise<Response>;
  /** Run a task turn to completion, draining the stream — for schedule fires (no client consumes it). */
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

  // Desktop ports: single-process, so lock + abort are in-memory; the job queue runs
  // inline (no Redis). `abortRegistry` doubles as the abort handle: a client fetch
  // disconnect aborts the in-flight turn via `abortRegistry.get(taskId)`.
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

  return {
    async runTaskStream(taskId, body, abortSignal) {
      // Client disconnect (fetch abort) → abort the in-flight turn.
      abortSignal?.addEventListener("abort", () => abortRegistry.get(taskId)?.abort());
      const uiStream = await startTurn(taskId, body);
      return createUIMessageStreamResponse({ stream: uiStream });
    },

    async runInBackground(taskId, body) {
      try {
        const uiStream = await startTurn(taskId, body);
        // Nothing consumes this run — drain the stream so the turn (and its finalize) completes.
        await uiStream.pipeTo(new WritableStream());
      } catch (error) {
        log.error("agent.background_run_failed", { taskId, err: describeError(error) });
      }
    },
  };
}
