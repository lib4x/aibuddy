/**
 * Admin queue dashboard — bull-board UI for monitoring BullMQ queues.
 *
 * Mounted at /admin/queues. Protected by requireAuth + requireRoles(["admin"]).
 * Returns 404 when Redis is not configured (no queues to show).
 */

import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { HonoAdapter } from "@bull-board/hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";

import { getQueues, QUEUE_NAMES } from "@/lib/queues";
import type { AppEnv } from "@/lib/types";
import { requireAuth } from "@/middleware/auth";
import { requireRoles } from "@/middleware/require-roles";

const app = new Hono<AppEnv>();

// Auth guard — all routes under this Hono instance require admin
app.use("*", requireAuth, requireRoles(["admin"]));

const queues = getQueues();

if (queues) {
  const serverAdapter = new HonoAdapter(serveStatic);
  serverAdapter.setBasePath("/admin/queues");

  createBullBoard({
    queues: QUEUE_NAMES.map((name) => new BullMQAdapter(queues[name])),
    serverAdapter,
  });

  app.route("/", serverAdapter.registerPlugin());
}

export default app;
