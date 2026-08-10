/**
 * Server-side singleton over the shared BrowserBridgePool factory.
 *
 * Index.ts wires the /ws/browser route to this pool; chat and task execution
 * services read it to inject per-user BrowserBridges into the agent context.
 */

import { createBrowserBridgePool } from "@aibuddy/backend";
import type { BrowserBridgePool } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";

export const browserBridgePool: BrowserBridgePool = createBrowserBridgePool({
  logger: createLogger("browser-bridge-pool"),
  // onUserTaskTrigger is wired in index.ts after the pool module loads,
  // to avoid a circular import between pool ↔ browser-task-entrypoint.
});
