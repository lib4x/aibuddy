import { Hono } from "hono";

import { createProjectSchema, updateProjectSchema } from "@aibuddy/common";
import type { ProjectService } from "@aibuddy/backend";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface ProjectsRouteDeps {
  h: H;
  service: ProjectService;
}

/**
 * Projects CRUD route factory. Transport-neutral: `h` (bound auth) and the
 * project service are injected by the composition root (server / desktop).
 */
export function createProjectsRoute({ h, service }: ProjectsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/projects
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.list(user.id);
    }),
  );

  // POST /api/projects
  app.post(
    "/",
    h({ auth: true, body: createProjectSchema, status: 201 }, async ({ user, body }) => {
      return service.create(user.id, body);
    }),
  );

  // GET /api/projects/:id
  app.get(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.get(user.id, params.id);
    }),
  );

  // PATCH /api/projects/:id
  app.patch(
    "/:id",
    h({ auth: true, body: updateProjectSchema }, async ({ user, params, body }) => {
      return service.update(user.id, params.id, body);
    }),
  );

  // DELETE /api/projects/:id
  app.delete(
    "/:id",
    h({ auth: true }, async ({ user, params }) => {
      return service.remove(user.id, params.id);
    }),
  );

  return app;
}
