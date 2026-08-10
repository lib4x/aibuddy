/**
 * Helpers for system-initiated task execution — paths where the orchestrator
 * runs without a real HTTP request (browser-task triggers, schedule fires).
 *
 * Shared between `services/browser-task-entrypoint.ts` and
 * `services/schedule-wiring.ts`. Keeps the auth-stub construction and the
 * SSE drain in one place.
 */

import type { Logger } from "@aibuddy/backend";

import type { AuthUser } from "@/lib/types";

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
