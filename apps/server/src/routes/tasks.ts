import { Hono } from "hono";

import { createTaskSchema, err, taskListQuerySchema, taskMessagesQuerySchema, updateTaskSchema } from "@zapvol/common";

import { h } from "@/lib/h";
import { RequestContext } from "@/lib/request-context";
import type { AppEnv, AuthUser } from "@/lib/types";
import { auth } from "@/auth";
import { db } from "@/db";
import { createTaskExecutionService } from "@/services/task-execution-service";
import { createTaskService } from "@/services/task-service";

const app = new Hono<AppEnv>();
const taskService = createTaskService(db);
const taskExecutionService = createTaskExecutionService(db);

// GET /api/tasks
app.get(
  "/",
  h({ auth: true, query: taskListQuerySchema }, async ({ user, validQuery }) => {
    return taskService.list(user.id, validQuery.projectId);
  }),
);

// POST /api/tasks
app.post(
  "/",
  h({ auth: true, body: createTaskSchema, status: 201 }, async ({ user, body }) => {
    return taskService.create(user.id, body);
  }),
);

// GET /api/tasks/:id
app.get(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return taskService.get(user.id, params.id);
  }),
);

// PATCH /api/tasks/:id
app.patch(
  "/:id",
  h({ auth: true, body: updateTaskSchema }, async ({ user, params, body }) => {
    return taskService.update(user.id, params.id, body);
  }),
);

// DELETE /api/tasks/:id
app.delete(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return taskService.remove(user.id, params.id);
  }),
);

// GET /api/tasks/:id/messages
app.get(
  "/:id/messages",
  h({ auth: true, query: taskMessagesQuerySchema }, async ({ user, params, validQuery }) => {
    return taskService.getMessages(user.id, params.id, validQuery);
  }),
);

// POST /api/tasks/:id/abort
app.post(
  "/:id/abort",
  h({ auth: true }, async ({ user, params }) => {
    return taskService.abort(user.id, params.id);
  }),
);

// GET /api/tasks/:id/stream — resume interrupted stream (Phase C: Redis buffered stream)
app.get("/:id/stream", async (c) => {
  // No active stream buffering yet — return 204 No Content
  return c.body(null, 204);
});

// POST /api/tasks/:id/messages — streaming agent execution (bypasses h() for SSE response)
app.post("/:id/messages", async (c) => {
  const taskId = c.req.param("id");

  try {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
    }
    const user = session.user as AuthUser;
    RequestContext.set({ userId: user.id });

    const body = await c.req.json();
    const response = await taskExecutionService.execute(taskId, user, body);
    return response;
  } catch (error) {
    console.error("[stream] ERROR:", error);
    return c.json(err("INTERNAL", error instanceof Error ? error.message : "Stream failed"), 500);
  }
});

export default app;
