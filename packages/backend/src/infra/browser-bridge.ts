/**
 * BrowserBridge — adapter to the user's Chrome extension over WebSocket.
 *
 * Each instance is scoped to a single user (the server/desktop layer constructs a
 * per-user bridge from the live WS connection). The agent's `browser` tool calls
 * `request()` for every action; scope enforcement and session TTL live on the
 * extension side, so the backend treats an error result as authoritative.
 *
 * Platforms:
 *   Server  — Hono WS endpoint holds connections per user (see apps/server).
 *   Desktop — Electron main runs a local WS server on loopback (future).
 */

import type { BrowserAction, BrowserBridgeError, BrowserBridgeEvent } from "@aibuddy/common";

export type BrowserBridgeActionResult = { ok: true; result: unknown } | { ok: false; error: BrowserBridgeError };

export interface BrowserBridge {
  /** True if an extension is currently connected for this user. */
  isConnected(): boolean;

  /**
   * Dispatch a browser action to the user's connected extension and await the result.
   *
   * The extension checks the domain blocklist before performing any CDP call, and
   * auto-creates a session on the target tab on first action. Blocklist hits return
   * `{ ok: false, error: { code: "domain_blocked", ... } }` and should be surfaced
   * to the agent as terminal errors — do not retry blindly on a different tab.
   *
   * Implementations should time-box the round-trip (default a few seconds for reads,
   * longer for `wait_for` / `navigate`) and return `{ error: { code: "timeout", ... } }`
   * rather than hanging.
   *
   * When `signal` is provided, aborting it resolves the pending request with an
   * `internal_error` and cleans up pool state. The extension may still execute the
   * action on its side; any late-arriving response is dropped as stray.
   */
  request(action: BrowserAction, signal?: AbortSignal): Promise<BrowserBridgeActionResult>;

  /**
   * Push an event to the user's extension (e.g. `task_milestone`). Drops silently if
   * the extension isn't connected — non-critical signalling only.
   */
  push(event: BrowserBridgeEvent): void;
}

/** Disconnected bridge — used when the user has no extension paired. */
export function createNoOpBrowserBridge(): BrowserBridge {
  return {
    isConnected: () => false,
    async request() {
      return {
        ok: false,
        error: {
          code: "internal_error",
          message: "Browser extension is not connected for this user",
        },
      };
    },
    push() {
      // no-op
    },
  };
}

/** Create a per-user BrowserBridge backed by a shared pool. */
export function createBrowserBridgeFromPool(
  pool: {
    isConnected(userId: string): boolean;
    request(
      userId: string,
      action: import("@aibuddy/common").BrowserAction,
      signal?: AbortSignal,
    ): Promise<BrowserBridgeActionResult>;
    push(userId: string, event: BrowserBridgeEvent): void;
  },
  userId: string,
): BrowserBridge {
  return {
    isConnected() {
      return pool.isConnected(userId);
    },
    async request(action, signal) {
      return await pool.request(userId, action, signal);
    },
    push(event) {
      pool.push(userId, event);
    },
  };
}
