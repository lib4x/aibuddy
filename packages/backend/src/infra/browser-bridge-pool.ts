/**
 * Platform-agnostic registry of live Browser Extension WebSocket connections.
 *
 * Ownership model: one connection per userId. Re-connecting (new extension
 * profile / reload) replaces the existing connection and fails any pending
 * requests.
 *
 * The pool is WS-library-agnostic — it talks to sockets only through the
 * minimal `BrowserBridgeSocket` interface, which Hono's `WSContext` (server)
 * and the `ws` library's `WebSocket` (desktop Electron main) both satisfy
 * structurally.
 */

import type {
  BrowserAction,
  BrowserBridgeError,
  BrowserBridgeEvent,
  BrowserBridgeMessage,
  BrowserBridgeRequest,
} from "@aibuddy/common";
import { browserBridgeMessageSchema } from "@aibuddy/common";

import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { BrowserBridgeActionResult } from "./browser-bridge";

const DEFAULT_TIMEOUT_MS = 30_000;
const NAVIGATE_TIMEOUT_MS = 60_000;
const WAIT_FOR_EXTRA_MS = 5_000;

/** Minimal contract the pool needs from a WS client. Hono's WSContext and the
 *  `ws` package's WebSocket both satisfy this structurally. */
export interface BrowserBridgeSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

interface PendingRequest {
  resolve: (value: BrowserBridgeActionResult) => void;
  timer: ReturnType<typeof setTimeout>;
  action: BrowserAction;
  /** Detach abort-signal listener — called on resolution (timeout / response / pool drain). */
  abortCleanup?: () => void;
}

export type UserTaskTriggerHandler = (
  userId: string,
  event: Extract<BrowserBridgeEvent, { type: "user_task_trigger" }>,
) => void;

export interface BrowserBridgePool {
  isConnected(userId: string): boolean;
  /**
   * Dispatch an action over WS and await the response. When `signal` is provided,
   * aborting it resolves the pending request with an `internal_error`; any
   * late-arriving response from the extension is dropped as stray.
   */
  request(userId: string, action: BrowserAction, signal?: AbortSignal): Promise<BrowserBridgeActionResult>;
  attach(userId: string, ws: BrowserBridgeSocket): void;
  detach(userId: string, reason?: string): void;
  handleMessage(userId: string, raw: string): void;
  /** Unicast an event to the user's extension (server→ext direction). Drops silently if not connected. */
  push(userId: string, event: BrowserBridgeEvent): void;
  /** Late-bind the user_task_trigger callback. Wiring order (pool singleton → task orchestrator
   *  → entrypoint) makes construction-time injection awkward, so we expose a setter. */
  setOnUserTaskTrigger(handler: UserTaskTriggerHandler | null): void;
  getStats(): { connections: number; inFlight: number };
}

export interface BrowserBridgePoolOptions {
  logger?: Logger;
  /**
   * Initial `user_task_trigger` handler. May also be set or replaced later via
   * `pool.setOnUserTaskTrigger(...)` — useful when the handler depends on services
   * constructed after the pool itself.
   */
  onUserTaskTrigger?: UserTaskTriggerHandler;
}

export function createBrowserBridgePool(options: BrowserBridgePoolOptions = {}): BrowserBridgePool {
  const logger: Logger = options.logger ?? noopLogger;
  let onUserTaskTrigger: UserTaskTriggerHandler | null = options.onUserTaskTrigger ?? null;

  const connections = new Map<string, BrowserBridgeSocket>();
  const pending = new Map<string, Map<string, PendingRequest>>();

  function failAllPending(userId: string, error: BrowserBridgeError): void {
    const userPending = pending.get(userId);
    if (!userPending) return;
    for (const [, p] of userPending) {
      clearTimeout(p.timer);
      p.abortCleanup?.();
      p.resolve({ ok: false, error });
    }
    pending.delete(userId);
  }

  function timeoutForAction(action: BrowserAction): number {
    if (action.type === "navigate") return NAVIGATE_TIMEOUT_MS;
    if (action.type === "wait_for") return (action.timeoutMs ?? 10_000) + WAIT_FOR_EXTRA_MS;
    return DEFAULT_TIMEOUT_MS;
  }

  return {
    isConnected(userId) {
      return connections.has(userId);
    },

    attach(userId, ws) {
      const existing = connections.get(userId);
      if (existing) {
        logger.info("browser-bridge.pool.replace_connection", { userId });
        try {
          existing.close(1000, "replaced by new connection");
        } catch {
          // ignore — already dead
        }
        failAllPending(userId, { code: "internal_error", message: "connection replaced" });
      }
      connections.set(userId, ws);
      logger.info("browser-bridge.pool.attached", { userId, total: connections.size });
    },

    detach(userId, reason) {
      if (!connections.delete(userId)) return;
      failAllPending(userId, {
        code: "internal_error",
        message: `extension disconnected${reason ? `: ${reason}` : ""}`,
      });
      logger.info("browser-bridge.pool.detached", { userId, reason, total: connections.size });
    },

    async request(userId, action, signal) {
      // Fast-path: already-aborted signal — no need to even check connection / send.
      if (signal?.aborted) {
        return { ok: false, error: { code: "internal_error", message: "aborted before send" } };
      }

      const ws = connections.get(userId);
      if (!ws) {
        return { ok: false, error: { code: "internal_error", message: "extension not connected" } };
      }

      const id = crypto.randomUUID();
      const msg: BrowserBridgeRequest = { type: "request", id, action };

      return await new Promise<BrowserBridgeActionResult>((resolve) => {
        const userPending = pending.get(userId) ?? new Map<string, PendingRequest>();
        pending.set(userId, userPending);

        const timer = setTimeout(() => {
          const entry = userPending.get(id);
          entry?.abortCleanup?.();
          userPending.delete(id);
          logger.warn("browser-bridge.pool.request_timeout", { userId, id, action: action.type });
          resolve({
            ok: false,
            error: { code: "timeout", message: `no response within ${timeoutForAction(action)}ms` },
          });
        }, timeoutForAction(action));

        // Wire external AbortSignal: aborting resolves the pending, clears the timer,
        // and removes the pool entry. The extension may still run the action; the
        // late-arriving response is handled by the stray-response drop.
        let abortCleanup: (() => void) | undefined;
        if (signal) {
          const onAbort = () => {
            const entry = userPending.get(id);
            if (!entry) return; // already resolved
            clearTimeout(entry.timer);
            userPending.delete(id);
            logger.info("browser-bridge.pool.request_aborted", { userId, id, action: action.type });
            resolve({ ok: false, error: { code: "internal_error", message: "aborted by caller" } });
          };
          signal.addEventListener("abort", onAbort);
          abortCleanup = () => signal.removeEventListener("abort", onAbort);
        }

        userPending.set(id, { resolve, timer, action, abortCleanup });

        try {
          ws.send(JSON.stringify(msg));
        } catch (err) {
          clearTimeout(timer);
          abortCleanup?.();
          userPending.delete(id);
          logger.error("browser-bridge.pool.send_failed", { userId, id, error: err });
          resolve({
            ok: false,
            error: { code: "internal_error", message: "failed to send over WebSocket" },
          });
        }
      });
    },

    handleMessage(userId, raw) {
      let parsed: BrowserBridgeMessage;
      try {
        parsed = browserBridgeMessageSchema.parse(JSON.parse(raw));
      } catch (err) {
        logger.warn("browser-bridge.pool.invalid_message", { userId, error: err });
        return;
      }

      switch (parsed.type) {
        case "response": {
          const userPending = pending.get(userId);
          const entry = userPending?.get(parsed.id);
          if (!entry) {
            logger.warn("browser-bridge.pool.stray_response", { userId, id: parsed.id });
            return;
          }
          clearTimeout(entry.timer);
          entry.abortCleanup?.();
          userPending?.delete(parsed.id);
          if (parsed.error) {
            entry.resolve({ ok: false, error: parsed.error });
          } else {
            entry.resolve({ ok: true, result: parsed.result ?? null });
          }
          return;
        }
        case "event": {
          logger.info("browser-bridge.pool.event", { userId, event: parsed.event });
          if (parsed.event.type === "user_task_trigger" && onUserTaskTrigger) {
            try {
              onUserTaskTrigger(userId, parsed.event);
            } catch (err) {
              logger.error("browser-bridge.pool.user_task_trigger_failed", { userId, error: err });
            }
          }
          return;
        }
        case "hello":
        case "ack":
        case "reject":
        case "request":
          logger.warn("browser-bridge.pool.unexpected_message", { userId, type: parsed.type });
          return;
      }
    },

    push(userId, event) {
      const ws = connections.get(userId);
      if (!ws) {
        logger.warn("browser-bridge.pool.push_dropped", { userId, type: event.type });
        return;
      }
      try {
        ws.send(JSON.stringify({ type: "event", event }));
      } catch (err) {
        logger.error("browser-bridge.pool.push_failed", { userId, type: event.type, error: err });
      }
    },

    setOnUserTaskTrigger(handler) {
      onUserTaskTrigger = handler;
    },

    getStats() {
      let inFlight = 0;
      for (const [, m] of pending) inFlight += m.size;
      return { connections: connections.size, inFlight };
    },
  };
}
