import { Hono } from "hono";

import { createProjectSchema, updateProjectSchema } from "@zapvol/common";
import { createProjectService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createProjectRepository } from "@/repositories/project-repository";

const app = new Hono<AppEnv>();
const projectService = createProjectService(createProjectRepository(db), createLogger("project"));

// GET /api/projects
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return projectService.list(user.id);
  }),
);

// POST /api/projects
app.post(
  "/",
  h({ auth: true, body: createProjectSchema, status: 201 }, async ({ user, body }) => {
    return projectService.create(user.id, body);
  }),
);

// GET /api/projects/:id
app.get(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return projectService.get(user.id, params.id);
  }),
);

// PATCH /api/projects/:id
app.patch(
  "/:id",
  h({ auth: true, body: updateProjectSchema }, async ({ user, params, body }) => {
    return projectService.update(user.id, params.id, body);
  }),
);

// DELETE /api/projects/:id
app.delete(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return projectService.remove(user.id, params.id);
  }),
);

export default app;
