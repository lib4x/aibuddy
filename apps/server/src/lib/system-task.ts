/**
 * Helpers for system-initiated task execution — paths where the orchestrator
 * runs without a real HTTP request (schedule fires, workbench enrich spawns,
 * career match analysis).
 *
 * Shared between `services/schedule-wiring.ts`, `routes/workbench.ts`, and
 * `services/career-match-service.ts`. Keeps the auth-stub construction, the SSE
 * drain, and the scenario-scoped fire-and-forget task spawn in one place.
 */

import { randomUUID } from "node:crypto";

import type { AppMessage } from "@aibuddy/common";
import type { Scenario, SettingService, TaskService } from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";

import type { AuthUser } from "@/lib/types";
import { scenarioCreateFields } from "@/services/scenario-registry";
import type { TaskOrchestrator } from "@/services/task-orchestrator";

/**
 * Minimal AuthUser stub for system-initiated tasks. The userId is trusted by
 * the caller (already authenticated via a different channel — pairing token
 * or schedule ownership). Other fields are placeholders; consumers reading
 * `email` / `name` should fetch from the user repo instead.
 */
export function buildSystemAuthUser(userId: string): AuthUser {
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

/**
 * Drain an SSE response body produced by `taskOrchestrator.execute()` when no
 * HTTP consumer is awaiting the chunks. Used by system-initiated runs to make
 * sure the orchestrator's stream completes (and onFinish callbacks run).
 */
export async function drainSseBody(body: ReadableStream<Uint8Array>, log: Logger): Promise<void> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } catch (err) {
    log.warn("system_task.drain_failed", { error: err });
  } finally {
    reader.releaseLock();
  }
}

export interface ScenarioTaskDeps {
  taskService: TaskService;
  taskOrchestrator: TaskOrchestrator;
  settings: SettingService;
}

export interface ScenarioTaskInput {
  /** Task owner — trusted by the caller (already authenticated via a different channel). */
  userId: string;
  /** The kickoff message text the agent reasons over. */
  prompt: string;
  /** The scenario this pass runs as — decides the tool loadout and the tools' default ids. */
  scenario: Scenario;
  /**
   * Runs exactly once after the pass settles — on drain completion, no-body, or
   * spawn error alike. Clear the caller's in-flight flag here (finalizeMatch /
   * finalizeEnrichment). Must not throw.
   */
  onSettle: () => void;
}

/**
 * Spawn a fire-and-forget background task owned by `userId`, running as `scenario`
 * (which decides the tool loadout and the tools' default ids): create a fresh task,
 * drive the orchestrator, drain the SSE body (no HTTP consumer waits), then run
 * `onSettle`. Never throws, never blocks the caller — returns synchronously.
 *
 * The shared engine behind career match analysis and workbench company
 * enrichment. (Schedule fires use a different shape — target reuse + drainPromise
 * chaining — and stay in `schedule-wiring.ts`.)
 */
export function spawnScenarioTask(deps: ScenarioTaskDeps, input: ScenarioTaskInput, log: Logger): void {
  const { userId, prompt, scenario, onSettle } = input;
  const message: AppMessage = {
    id: randomUUID(),
    role: "user",
    parts: [{ type: "text", text: prompt }],
  };
  void (async () => {
    try {
      // The scenario binds the model + planning stamped on the row (a system task has no client to
      // send them), so the run isn't left on a null model / default-less planning.
      const { task } = await deps.taskService.create(userId, {
        message,
        ...(await scenarioCreateFields(scenario, deps.settings)),
      });
      const response = await deps.taskOrchestrator.execute(
        task.id,
        buildSystemAuthUser(userId),
        { id: message.id, message },
        scenario,
      );
      if (response.body) void drainSseBody(response.body, log).finally(onSettle);
      else {
        log.warn("scenario_task.no_body", { scenario, taskId: task.id });
        onSettle();
      }
    } catch (err) {
      log.error("scenario_task.spawn_failed", { scenario, err }, "Could not spawn scenario task");
      onSettle();
    }
  })();
}
