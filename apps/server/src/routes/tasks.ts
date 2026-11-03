import { readFile } from "node:fs/promises";
import { Hono } from "hono";

import {
  artifactContentQuerySchema,
  createTaskSchema,
  err,
  receivedMessageSchema,
  setMessageFeedbackSchema,
  taskListQuerySchema,
  taskMessagesQuerySchema,
  taskRatingSchema,
  updateTaskSchema,
} from "@aibuddy/common";
import type { ArtifactContent } from "@aibuddy/common";
import { createInlineJobQueue, type ScenarioDescriptor } from "@aibuddy/core";
import { createSandbox } from "@aibuddy/sandbox";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import type { AppEnv } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { createBullMQJobQueue } from "@/infra/bullmq-job-queue";
import { requireAuth } from "@/middleware/auth";
import { createTaskActivityRepository } from "@/repositories/task-activity-repository";
import { createTaskOverviewRepository } from "@/repositories/task-overview-repository";
import { serverServices } from "@/service-registry";
import { cleanupDeletedScenarioTask } from "@/services/scenario-cleanup";
import { createTaskOrchestrator } from "@/services/task-orchestrator";
import { createTaskOverviewService } from "@/services/task-overview-service";

const log = createLogger("task");
const app = new Hono<AppEnv>();
// taskService carries verifyConversationAccess (wired in the service registry) so
// artifact endpoints can authorize a sandbox-host id that may be a chat
// conversation id as well as a task id.
const taskService = serverServices.task;
const taskOverviewService = createTaskOverviewService(
  taskService,
  createTaskOverviewRepository(db),
  createTaskActivityRepository(db),
);

app.get(
  "/:id/credits",
  h({ auth: true }, async ({ user, params }) => taskOverviewService.getCredits(user.id, params.id)),
);

app.get(
  "/:id/overview",
  h({ auth: true }, async ({ user, params }) => taskOverviewService.get(user.id, params.id)),
);
app.put(
  "/:id/rating",
  h({ auth: true, body: taskRatingSchema }, async ({ user, params, body }) =>
    taskOverviewService.saveRating(user.id, params.id, body),
  ),
);
app.delete(
  "/:id/rating",
  h({ auth: true }, async ({ user, params }) => taskOverviewService.clearRating(user.id, params.id)),
);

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
    return taskService.list(user.id, validQuery);
  }),
);

// POST /api/tasks
app.post(
  "/",
  h({ auth: true, body: createTaskSchema, status: 201 }, async ({ user, body }) => {
    const result = await taskService.create(user.id, body);
    // 推 WS:让该用户所有 tab 的 sidebar 立刻看到新任务
    wsHub.sendToUser(user.id, {
      type: "task:event",
      taskId: result.task.id,
      kind: "created",
    });
    return result;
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
    // Read the task's scenario descriptor (its "source") BEFORE removal, then run the cleanup that
    // source implies — e.g. a job_coach task drops its dangling link on the JobMatch. App-level
    // cascade by source, not a DB FK. No-op for ordinary tasks.
    const doomed = await taskService.getTaskForExecution(user.id, params.id);
    await taskService.remove(user.id, params.id);
    await cleanupDeletedScenarioTask(doomed?.metadata?.scenario as ScenarioDescriptor | undefined);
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

// PATCH /api/tasks/:id/messages/:messageId/feedback — 设置/清除某条回复的 👍/👎 评价
app.patch(
  "/:id/messages/:messageId/feedback",
  h({ auth: true, body: setMessageFeedbackSchema }, async ({ user, params, body }) => {
    await taskService.setMessageFeedback(user.id, params.id, params.messageId, body.feedback);
  }),
);

// GET /api/tasks/:id/artifact?path=... — 下载 complete 工具交付的产物文件
// 裸响应(原始字节流 + Content-Disposition),不能走 h()(会被 c.json(ok()) 包裹),与 /:id/stream 同理。
// AppError(任务不存在 / 越权)由全局 onError 兜底转成标准错误响应。
app.get("/:id/artifact", requireAuth, async (c) => {
  const user = c.get("user");
  const taskId = c.req.param("id");
  const filePath = c.req.query("path");
  if (!filePath) return c.json(err("VALIDATION", "path query param required"), 422);

  // 鉴权 + 越权拦截:sandbox-host id 可能是 task 或 chat conversation,任一归属通过即放行。
  await taskService.assertArtifactAccess(user.id, taskId);

  // 按 SANDBOX_TYPE 重建任务沙箱;node 下文件已落盘,可直接读回。
  const sandbox = await createSandbox({ id: taskId }).ensureReady();
  const info = await sandbox.getFileInfo(filePath);
  // 越界路径会被 resolvePath 静默回退到 workspace 根(目录),type !== "file" 拦掉。
  if (!info || info.type !== "file") {
    return c.json(err("NOT_FOUND", "Artifact not found"), 404);
  }

  // 读原始字节 —— 不能用 sandbox.readFile(它按行切片 + 文本编码,会损坏 xlsx/pdf/图片)。
  const data = await readFile(info.path);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(info.name)}`,
      "Content-Length": String(info.size ?? data.byteLength),
    },
  });
});

// GET /api/tasks/:id/artifact-content?path=... — 读 complete 交付物的文本内容用于面板预览。
// 仅文本类(md / txt / code);二进制(xlsx / pdf / 图片)走 /artifact 下载。
// 走 h()(返回 JSON Result),与裸字节流的 /artifact 不同。沙箱重建 + 越权拦截同 /artifact。
app.get(
  "/:id/artifact-content",
  h(
    { auth: true, query: artifactContentQuerySchema },
    async ({ user, params, validQuery }): Promise<ArtifactContent> => {
      return taskService.readArtifactContent(user.id, params.id, validQuery.path);
    },
  ),
);

// POST /api/tasks/:id/abort
app.post(
  "/:id/abort",
  h({ auth: true }, async ({ user, params }) => {
    return taskOrchestrator.abort(user.id, params.id);
  }),
);

// GET /api/tasks/:id/stream — resume interrupted stream via Redis-buffered recovery
// 流响应不能走 h() (会被 c.json(ok(...)) 包),用 requireAuth 中间件 + 裸 c
app.get("/:id/stream", requireAuth, async (c) => {
  try {
    const taskId = c.req.param("id");
    const response = await taskOrchestrator.resumeStream(taskId);
    // Stream not found or already done → 204, AI SDK resume protocol
    if (!response) return c.body(null, 204);
    return response;
  } catch (error) {
    console.error("[stream-resume] ERROR:", error);
    return c.json(err("INTERNAL", error instanceof Error ? error.message : "Stream resume failed"), 500);
  }
});

// POST /api/tasks/:id/messages — streaming agent execution
app.post("/:id/messages", requireAuth, async (c) => {
  const taskId = c.req.param("id");
  try {
    const user = c.get("user");
    const body = receivedMessageSchema.parse(await c.req.json());
    return await taskOrchestrator.execute(taskId, user, body);
  } catch (error) {
    console.error("[stream] ERROR:", error);
    return c.json(err("INTERNAL", error instanceof Error ? error.message : "Stream failed"), 500);
  }
});

export default app;
