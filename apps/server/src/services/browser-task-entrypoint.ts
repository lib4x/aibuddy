/**
 * Entry point for tasks triggered from inside the user's browser (extension floating
 * ball / Cmd+K).
 *
 * Flow:
 *   1. `user_task_trigger` event arrives via BrowserBridgePool
 *   2. Compose an initial user message that prefixes the prompt with the triggering
 *      page's context (URL, title, optional selection)
 *   3. Persist a fresh task + first user message via `taskService.create` — this
 *      mirrors the POST /api/tasks route that the web UI uses on task creation.
 *      `taskOrchestrator.execute` fails NOT_FOUND if the task row isn't there.
 *   4. Hand off to `taskOrchestrator.execute()` — it re-upserts the message
 *      (idempotent by message.id, same as the web UI auto-send path) and runs
 *      the agent. The SSE response body is drained internally since no HTTP
 *      consumer is waiting. The main web UI can display the task via its
 *      normal `/task/:id` route (same persisted state).
 *
 * Milestone events (`task_started` / `task_milestone` / `task_completed` / `task_failed`)
 * are pushed from inside the orchestrator itself. This service only wires the
 * trigger into the orchestrator.
 */

import type { BrowserBridgeEvent, ZapvolMessage } from "@zapvol/common";
import type { BrowserBridgePool, Logger, TaskServiceInstance } from "@zapvol/backend";

import type { AuthUser } from "@/lib/types";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

type UserTaskTriggerEvent = Extract<BrowserBridgeEvent, { type: "user_task_trigger" }>;

export interface BrowserTaskEntrypointDeps {
  pool: BrowserBridgePool;
  taskOrchestrator: TaskOrchestrator;
  taskService: TaskServiceInstance;
  log: Logger;
}

export interface BrowserTaskEntrypoint {
  trigger(userId: string, event: UserTaskTriggerEvent): Promise<void>;
}

export function createBrowserTaskEntrypoint(deps: BrowserTaskEntrypointDeps): BrowserTaskEntrypoint {
  return {
    async trigger(userId, event) {
      const user = buildAuthUserStub(userId);
      const message = composeInitialMessage(event);
      let taskId: string | null = null;

      try {
        // 1. Persist task row + first user message — without this, taskOrchestrator.execute
        //    throws NOT_FOUND at getTaskForExecution.
        const { task } = await deps.taskService.create(userId, { message });
        taskId = task.id;

        // 2. Run the agent. Orchestrator upserts the received message by id (idempotent),
        //    so sending the same `message` here doesn't duplicate the row persisted above.
        const response = await deps.taskOrchestrator.execute(task.id, user, {
          id: message.id,
          message,
        });
        const body = response.body;
        if (body) {
          void drainStream(body, deps.log);
        } else {
          deps.log.warn("browser-task.no_response_body", { userId, taskId });
        }
      } catch (err) {
        deps.log.error("browser-task.execute_failed", { userId, taskId, error: err });
        if (taskId) {
          deps.pool.push(userId, {
            type: "task_failed",
            taskId,
            error: { code: "internal_error", message: err instanceof Error ? err.message : String(err) },
          });
        }
      }
    },
  };
}

function composeInitialMessage(event: UserTaskTriggerEvent): ZapvolMessage {
  const lines: string[] = [
    `[Triggered from ${event.pageDomain} — ${event.pageUrl}]`,
    `[Page title: ${event.pageTitle || "(untitled)"}]`,
  ];
  if (event.selection) {
    const selection = event.selection.length > 400 ? `${event.selection.slice(0, 400)}…` : event.selection;
    lines.push(`[Selected text: ${selection}]`);
  }
  lines.push("", event.prompt);

  return {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: lines.join("\n") }],
  } as ZapvolMessage;
}

/**
 * Build a minimal AuthUser from a userId.
 *
 * The extension is already authenticated via the pairing-token handshake, so the
 * userId is trusted. `task-orchestrator.execute` currently only reads `user.id`;
 * other fields are placeholder stubs. If a downstream consumer starts reading
 * `email` / `name`, fetch from the user repo here instead.
 */
function buildAuthUserStub(userId: string): AuthUser {
  return {
    id: userId,
    email: "",
    name: "",
    image: null,
    emailVerified: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

async function drainStream(body: ReadableStream<Uint8Array>, log: Logger): Promise<void> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } catch (err) {
    log.warn("browser-task.drain_failed", { error: err });
  } finally {
    reader.releaseLock();
  }
}
