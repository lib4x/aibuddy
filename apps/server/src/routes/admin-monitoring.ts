/**
 * Admin monitoring — runtime snapshot for the service-monitor page.
 *
 * Mounted at /api/admin/monitoring. Admin-only: it exposes hostnames, process
 * memory and queue depth, which is infrastructure detail rather than user data.
 */
import { Hono } from "hono";

import { ADMIN_API_BINDINGS } from "@aibuddy/common";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { createMonitoringService } from "@/services/monitoring-service";

const app = new Hono<AppEnv>();

const monitoringService = createMonitoringService();

// GET /api/admin/monitoring
app.get(
  "/",
  h({ auth: { permissions: ADMIN_API_BINDINGS["GET /monitoring"].permissions } }, async () => {
    return monitoringService.getSnapshot();
  }),
);

export default app;
