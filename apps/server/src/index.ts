import "dotenv/config";

import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { cors } from "hono/cors";

import {
  createAgentService,
  createCreditService,
  createTaskService,
  initToolRegistry,
  skillRegistry,
} from "@zapvol/backend";

import { globalErrorHandler } from "@/lib/error-handler";
import { h } from "@/lib/h";
import { logger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createDevBrowserPairingValidator } from "@/infra/browser-pairing";
import { pinoLogger } from "@/middleware/pino-logger";
import { requestContext } from "@/middleware/request-context";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import adminRoute from "@/routes/admin";
import adminQueuesRoute from "@/routes/admin-queues";
import agentRoute from "@/routes/agents";
import aiTextRoute from "@/routes/ai-text";
import apiKeyRoute from "@/routes/api-keys";
import authRoute from "@/routes/auth";
import { createBrowserBridgeHandler } from "@/routes/browser-bridge";
import browserExtensionRoute from "@/routes/browser-extension";
import chatRoute from "@/routes/chats";
import creditRoute from "@/routes/credits";
import kanbanRoute from "@/routes/kanban";
import mcpOAuthRoute from "@/routes/mcp-oauth";
import mcpServerRoute from "@/routes/mcp-servers";
import modelRoute from "@/routes/models";
import projectRoute from "@/routes/projects";
import { createSchedulesRoute } from "@/routes/schedules";
import skillRoute from "@/routes/skills";
import taskRoute, { taskOrchestrator } from "@/routes/tasks";
import uploadRoute from "@/routes/upload";
import userRoute from "@/routes/users";
import { createWsHandler } from "@/routes/ws";
import { createBrowserTaskEntrypoint } from "@/services/browser-task-entrypoint";
import { buildScheduleSubsystem } from "@/services/schedule-wiring";
import { createWsService } from "@/services/ws-service";

// Register core tools at startup (before any request handling)
initToolRegistry();
skillRegistry.setLogger(logger);

const app = new Hono<AppEnv>();
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

// Global middleware — order matters: context → logger → cors
app.use("*", requestContext);
app.use("*", pinoLogger());
app.use(
  "*",
  cors({
    origin: ["http://localhost:8000", "http://localhost:8002"],
    credentials: true,
  }),
);

// Global error handler — converts AppError to err() response
app.onError(globalErrorHandler);

// WebSocket route — must be registered before other routes
const wsService = createWsService({ taskOrchestrator });
const wsHandler = createWsHandler(upgradeWebSocket as any, wsService);
app.get("/ws", wsHandler as any);

// Browser Extension WS bridge — per-user, pairing-token authenticated
const browserBridgeHandler = createBrowserBridgeHandler(
  upgradeWebSocket as any,
  browserBridgePool,
  createDevBrowserPairingValidator(),
);
app.get("/ws/browser", browserBridgeHandler as any);

// Page-triggered task entrypoint (Cmd+K inside extension → backend task).
// Late-bound because the pool singleton loads before taskOrchestrator is ready.
const browserTaskEntrypointLog = logger.child({ scope: "browser-task-entrypoint" });
const browserTaskEntrypoint = createBrowserTaskEntrypoint({
  pool: browserBridgePool,
  taskOrchestrator,
  taskService: createTaskService(createTaskRepository(db), browserTaskEntrypointLog),
  log: browserTaskEntrypointLog,
});
browserBridgePool.setOnUserTaskTrigger((userId, event) => {
  void browserTaskEntrypoint.trigger(userId, event);
});

// Schedule subsystem — recurring agent tasks. Wires CRUD service + fire handler +
// BullMQ Worker. start() boots reconciliation and fire-runner (no-op without Redis).
const scheduleTaskService = createTaskService(createTaskRepository(db), logger.child({ scope: "schedule-task" }));
const creditService = createCreditService(createCreditRepository(db), logger.child({ scope: "schedule-credit" }));
const scheduleSubsystem = buildScheduleSubsystem({
  db,
  taskService: scheduleTaskService,
  taskOrchestrator,
  hasQuota: async (userId) => {
    const { credits } = await creditService.checkQuota(userId);
    return credits > 0;
  },
});
void scheduleSubsystem.start();

// Wire `wait_and_resume` agent tool: per-request factory closes over the
// schedule subsystem's service. agentId for the new schedule row is sourced
// from the user's first available agent (NOT NULL constraint), since
// continuation schedules don't actually use that field at fire time — the
// continuation reuses the parent task's resolved agent.
const agentServiceForContinuation = createAgentService(
  createAgentRepository(db),
  logger.child({ scope: "schedule-continuation" }),
);
taskOrchestrator.setWaitAndResumeFactory(async (perReq, input) => {
  const agents = await agentServiceForContinuation.list();
  const fallbackAgent = agents[0];
  if (!fallbackAgent) {
    throw new Error("wait_and_resume requires at least one agent in the system");
  }
  const row = await scheduleSubsystem.service.createContinuation({
    userId: perReq.userId,
    parentTaskId: perReq.taskId,
    agentId: fallbackAgent.id,
    delaySeconds: input.delaySeconds,
    prompt: input.prompt,
    timezone: perReq.timezone,
    name: `Task continuation`,
  });
  return { scheduleId: row.id, willRunAt: new Date(row.nextRunAt) };
});

// Liveness probe — used by Railway healthcheck and load balancer.
// Public, no auth, no DB call (DB is checked by separate /health/ready if needed).
app.get(
  "/health",
  h({}, async () => ({ ok: true })),
);

// Routes — auth handled per-route via h() declarations
app.route("/api/auth", authRoute);
app.route("/api/tasks", taskRoute);
app.route("/api/chats", chatRoute);
app.route("/api/users", userRoute);
app.route("/api/api-keys", apiKeyRoute);
app.route("/api/models", modelRoute);
app.route("/api/projects", projectRoute);
app.route("/api/mcp-servers", mcpServerRoute);
app.route("/api/mcp-oauth", mcpOAuthRoute);
app.route("/api/skills", skillRoute);
app.route("/api/credits", creditRoute);
app.route("/api/upload", uploadRoute);
app.route("/api/agents", agentRoute);
app.route("/api/ai", aiTextRoute);
app.route("/api/admin", adminRoute);
app.route("/api/browser-extension", browserExtensionRoute);
app.route("/api/kanban", kanbanRoute);
app.route(
  "/api/schedules",
  createSchedulesRoute({ scheduleService: scheduleSubsystem.service, fireHandler: scheduleSubsystem.fireHandler }),
);
app.route("/admin/queues", adminQueuesRoute);

const server = serve({ fetch: app.fetch, port: 8001 }, () => {
  logger.info("server.started", { port: 8001 }, "Server running on http://localhost:8001");
});

injectWebSocket(server);

export { upgradeWebSocket };
export default app;
