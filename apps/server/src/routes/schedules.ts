import { Hono } from "hono";

import {
  createScheduleSchema,
  previewCronSchema,
  scheduleRunsQuerySchema,
  toggleScheduleSchema,
  updateScheduleSchema,
} from "@zapvol/common";
import { AppError, previewNextRuns, validateCron } from "@zapvol/backend";
import type { ScheduleFireHandler, ScheduleServiceInstance } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";

interface SchedulesRouteDeps {
  scheduleService: ScheduleServiceInstance;
  fireHandler: ScheduleFireHandler;
}

export function createSchedulesRoute(deps: SchedulesRouteDeps): Hono<AppEnv> {
  const log = createLogger("schedules");
  const app = new Hono<AppEnv>();

  // GET /api/schedules
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return deps.scheduleService.list(user.id);
    }),
  );

  // POST /api/schedules/preview — public-by-auth; computes next runs for a cron+tz
  app.post(
    "/preview",
    h({ auth: true, body: previewCronSchema }, async ({ body }) => {
      const v = validateCron(body.cronExpr, body.timezone);
      if (!v.valid) throw AppError.validation(`Invalid cron: ${v.error}`);
      const dates = previewNextRuns(body.cronExpr, body.timezone, body.count);
      return { runs: dates.map((d) => d.getTime()) };
    }),
  );

  // POST /api/schedules
  app.post(
    "/",
    h({ auth: true, body: createScheduleSchema, status: 201 }, async ({ user, body }) => {
      return deps.scheduleService.create(user.id, body);
    }),
  );

  // GET /api/schedules/:id
  app.get(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return deps.scheduleService.get(user.id, params.id);
    }),
  );

  // PATCH /api/schedules/:id
  app.patch(
    "/:id",
    h({ auth: true, body: updateScheduleSchema }, async ({ user, params, body }) => {
      return deps.scheduleService.update(user.id, params.id, body);
    }),
  );

  // DELETE /api/schedules/:id
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return deps.scheduleService.remove(user.id, params.id);
    }),
  );

  // POST /api/schedules/:id/toggle
  app.post(
    "/:id/toggle",
    h({ auth: true, body: toggleScheduleSchema }, async ({ user, params, body }) => {
      return deps.scheduleService.toggle(user.id, params.id, body.enabled);
    }),
  );

  // GET /api/schedules/:id/runs — paginated audit log of fires
  app.get(
    "/:id/runs",
    h({ auth: true, query: scheduleRunsQuerySchema }, async ({ user, params, validQuery }) => {
      return deps.scheduleService.listRuns(user.id, params.id, validQuery);
    }),
  );

  // POST /api/schedules/:id/run-now — invoke fire handler synchronously
  app.post(
    "/:id/run-now",
    h({ auth: true }, async ({ user, params }) => {
      // Ownership check via service
      await deps.scheduleService.get(user.id, params.id);
      log.info("schedule.run_now_requested", { scheduleId: params.id, userId: user.id });
      // Fire handler is fire-and-forget by design; await it here so the API
      // returns after persistence + run completion. UI can poll lastTaskId.
      await deps.fireHandler(params.id);
      return deps.scheduleService.get(user.id, params.id);
    }),
  );

  return app;
}
