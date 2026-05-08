import { UI_MESSAGE_STREAM_HEADERS } from "ai";
import { Hono } from "hono";

import {
  createTaskSchema,
  err,
  receivedMessageSchema,
  taskListQuerySchema,
  taskMessagesQuerySchema,
  updateTaskSchema,
} from "@zapvol/common";
import { createInlineJobQueue, createTaskService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { RequestContext } from "@/lib/request-context";
import type { AppEnv, AuthUser } from "@/lib/types";
import { auth } from "@/auth";
import { db } from "@/db";
import { createBullMQJobQueue } from "@/infra/bullmq-job-queue";
import { createTaskRepository } from "@/repositories/task-repository";
import { createTaskOrchestrator } from "@/services/task-orchestrator";

const log = createLogger("task");
const app = new Hono<AppEnv>();
const taskService = createTaskService(createTaskRepository(db), log);

// Job queue backend selection.
//   auto   — BullMQ when REDIS_URL is set, otherwise inline (default)
//   inline — force in-process Promise execution; no Redis, no worker process
//   bullmq — force BullMQ; fail fast if REDIS_URL is unset
const jobQueueMode = (process.env.JOB_QUEUE_MODE ?? "auto") as "auto" | "inline" | "bullmq";
const queues = jobQueueMode === "inline" ? null : getQueues();
if (jobQueueMode === "bullmq" && !queues) {
  throw new Error("JOB_QUEUE_MODE=bullmq requires REDIS_URL to be set");
}
const jobQueue = queues ? createBullMQJobQueue(queues) : createInlineJobQueue(log);
log.info("job_queue.mode", { mode: queues ? "bullmq" : "inline", configured: jobQueueMode });
export const taskOrchestrator = createTaskOrchestrator(db, jobQueue);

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

// GET /api/tasks/:id/messages — returns messages + streamStatus for resume decision
app.get(
  "/:id/messages",
  h({ auth: true, query: taskMessagesQuerySchema }, async ({ user, params, validQuery }) => {
    const [messages, streamStatus] = await Promise.all([
      taskService.getMessages(user.id, params.id, validQuery),
      taskOrchestrator.getStreamStatus(params.id),
    ]);
    return { messages, streamStatus };
  }),
);

// POST /api/tasks/:id/abort
app.post(
  "/:id/abort",
  h({ auth: true }, async ({ user, params }) => {
    return taskOrchestrator.abort(user.id, params.id);
  }),
);

// GET /api/tasks/:id/stream — resume interrupted stream via Redis-buffered recovery
app.get("/:id/stream", async (c) => {
  try {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      return c.json(err("UNAUTHORIZED", "Authentication required"), 401);
    }

    const taskId = c.req.param("id");
    const stream = await taskOrchestrator.resumeStream(taskId);

    // Stream not found or already done → 204, AI SDK resume protocol
    if (stream == null) {
      return c.body(null, 204);
    }

    // Active stream → return with UI_MESSAGE_STREAM_HEADERS
    return new Response(stream, { headers: UI_MESSAGE_STREAM_HEADERS });
  } catch (error) {
    console.error("[stream-resume] ERROR:", error);
    return c.json(err("INTERNAL", error instanceof Error ? error.message : "Stream resume failed"), 500);
  }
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

    const body = receivedMessageSchema.parse(await c.req.json());

    return await taskOrchestrator.execute(taskId, user, body);
  } catch (error) {
    console.error("[stream] ERROR:", error);
    return c.json(err("INTERNAL", error instanceof Error ? error.message : "Stream failed"), 500);
  }
});

export default app;
