import "dotenv/config";

import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { createCreditService, createTaskService, setLogger } from "@zapvol/backend";

import { abortManager, SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { globalErrorHandler } from "@/lib/error-handler";
import { h } from "@/lib/h";
import { flushLogger, logger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { RequestContext } from "@/lib/request-context";
import type { AppEnv } from "@/lib/types";
import { initAgentRuntime } from "@/bootstrap/agent-runtime";
import { db } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createDevBrowserPairingValidator } from "@/infra/browser-pairing";
import { createBullMQNudgeScheduler } from "@/infra/bullmq-nudge-scheduler";
import { pinoLogger } from "@/middleware/pino-logger";
import { requestContext } from "@/middleware/request-context";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import adminRoute from "@/routes/admin";
import adminQueuesRoute from "@/routes/admin-queues";
import agentRoute from "@/routes/agents";
import aiTextRoute from "@/routes/ai-text";
import apiKeyRoute from "@/routes/api-keys";
import attachmentsRoute from "@/routes/attachments";
import authRoute from "@/routes/auth";
import { createBrowserBridgeHandler } from "@/routes/browser-bridge";
import browserExtensionRoute from "@/routes/browser-extension";
import { createChatsRoute } from "@/routes/chats";
import creditRoute from "@/routes/credits";
import deliverablesRoute from "@/routes/deliverables";
import kanbanRoute from "@/routes/kanban";
import mcpOAuthRoute from "@/routes/mcp-oauth";
import mcpServerRoute from "@/routes/mcp-servers";
import modelRoute from "@/routes/models";
import projectRoute from "@/routes/projects";
import { createSchedulesRoute } from "@/routes/schedules";
import skillRoute from "@/routes/skills";
import taskRoute, { taskOrchestrator } from "@/routes/tasks";
import { createTeamsRoute } from "@/routes/teams";
import uploadRoute from "@/routes/upload";
import userRoute from "@/routes/users";
import { createWsHandler } from "@/routes/ws";
import { createBrowserTaskEntrypoint } from "@/services/browser-task-entrypoint";
import { createChatOrchestrator } from "@/services/chat-orchestrator";
import { buildNudgeSubsystem } from "@/services/nudge-wiring";
import { buildScheduleSubsystem } from "@/services/schedule-wiring";
import { createTaskReconciler } from "@/services/task-reconciliation";
import { createTeamMemberReaper } from "@/services/team-member-reaper";
import { installTeamWakeBridge } from "@/services/team-wake-bridge";
import { recoverActiveMemberStreams } from "@/services/team-wiring";
import { createWsService } from "@/services/ws-service";

// Install the ambient logger for @zapvol/backend before any backend code runs.
// Backend modules take their logger via getLogger("module") instead of a
// threaded `log` param; this hands them the pino + AsyncLocalStorage impl.
setLogger(logger);

// Tool registry + skill subsystem (process-global). The worker inits these too
// (separate process) via the same helper. This (API) process owns the R2 → DB
// skill-mirror reconcile that feeds the admin list.
initAgentRuntime({ reconcileSystemSkills: true });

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
    // /api/auth/get-session 响应会写 set-auth-jwt;不暴露浏览器 JS 读不到
    exposeHeaders: ["set-auth-jwt"],
  }),
);

// Global error handler — converts AppError to err() response
app.onError(globalErrorHandler);

// Nudge scheduler — debounced delayed-job timer for chat-channel Nudge agent.
// Created up-front so both chatExecution (agent writes) and the chats route
// (user writes) share the same scheduler instance; nudgeSubsystem boots its
// worker later. Null when REDIS is unavailable — feature degrades cleanly.
const queues = getQueues();
const nudgeScheduler = queues ? createBullMQNudgeScheduler(queues.nudge) : null;

// Chat execution — single instance shared by the WS service (user-message
// path) and team-wake-bridge (team-event path). Both routes need the same
// activeStreams map to enforce one-stream-per-conversation correctly.
const chatOrchestrator = createChatOrchestrator({ nudgeScheduler });

// WebSocket route — must be registered before other routes
const wsService = createWsService({ taskOrchestrator, chatExecution: chatOrchestrator });
const wsHandler = createWsHandler(upgradeWebSocket as any, wsService);
app.get("/ws", wsHandler as any);

// Team→chat wake bridge. Subscribes to team events and re-triggers Lead
// turns in the host conversation when a member event warrants attention.
// Must be installed after chatExecution is created, before any team can
// emit events (which requires team-services init). The bridge eagerly
// initializes team services as a side effect.
installTeamWakeBridge({ db, chatExecution: chatOrchestrator });

// Server-restart recovery — `activeStreams` is in-process state; any team
// member running when the previous process died is a DB zombie until we
// re-spawn it. Run AFTER installTeamWakeBridge so the bus already has its
// state-broadcast subscriber attached (member events during recovery flow
// to the frontend). Fire-and-forget: scan is sequential and may take
// seconds for large teams, but it doesn't block HTTP boot — incoming
// requests during recovery hit the same `activeStreams` map and find
// either the in-flight rebuild or the just-installed entry.
void recoverActiveMemberStreams(db).catch((err) => {
  logger.error(
    "team.recovery_failed",
    { error: err instanceof Error ? err.message : String(err) },
    "Team member stream recovery threw — zombie members may persist until next event",
  );
});

// Team member reaper —— heartbeat-based zombie detection for team member
// streams. Started after recovery + wake-bridge so its first tick (30s
// later) doesn't compete with recover's claims. The reaper handles
// post-recovery zombies (e.g. a stream that crashed mid-step but the
// process didn't restart) and ongoing zombies in steady-state.
const teamMemberReaper = createTeamMemberReaper({
  log: logger.child({ scope: "team-member-reaper" }),
});
teamMemberReaper.start();

// Browser Extension WS bridge — per-user, pairing-token authenticated
const browserBridgeHandler = createBrowserBridgeHandler(
  upgradeWebSocket as any,
  browserBridgePool,
  createDevBrowserPairingValidator(),
);
app.get("/ws/browser", browserBridgeHandler as any);

// Page-triggered task entrypoint (Cmd+K inside extension → backend task).
// Late-bound because the pool singleton loads before taskOrchestrator is ready.
const browserTaskEntrypointLog = logger.child({ module: "browser-task-entrypoint" });
const browserTaskEntrypoint = createBrowserTaskEntrypoint({
  pool: browserBridgePool,
  taskOrchestrator,
  taskService: createTaskService(createTaskRepository(db)),
  log: browserTaskEntrypointLog,
});
browserBridgePool.setOnUserTaskTrigger((userId, event) => {
  // Establish an ALS context so the whole trigger → task-create → orchestrate
  // chain logs under scope "browser-entrypoint" (this path runs outside any
  // HTTP request, so there's no ambient traceId otherwise).
  void RequestContext.run({ traceId: RequestContext.newTraceId(), userId, scope: "browser-entrypoint" }, () =>
    browserTaskEntrypoint.trigger(userId, event),
  );
});

// Schedule subsystem — recurring agent tasks. Wires CRUD service + fire handler +
// BullMQ Worker. start() boots reconciliation and fire-runner (no-op without Redis).
const scheduleTaskService = createTaskService(createTaskRepository(db));
const creditService = createCreditService(createCreditRepository(db));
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

// Nudge subsystem — chat-channel idle analyser. armNudge debounce + worker.
// Disabled silently when Redis is absent (chat works without nudge).
const nudgeSubsystem = buildNudgeSubsystem({ chatExecutionService: chatOrchestrator });
void nudgeSubsystem.start();

// Task reconciler —— 多实例环境下清理僵尸任务(进程死亡 / 滚动升级残留的 isActive=true 行)。
// 60s 后跑首次,之后每 2 分钟扫一次。操作幂等,多实例并发跑无害。
const taskReconciler = createTaskReconciler({
  taskRepo: createTaskRepository(db),
  log: logger.child({ scope: "task-reconciler" }),
});
taskReconciler.start();

// `wait_and_resume` is wired directly inside task-runner (from an injected
// schedule service built off db + the scheduling queue), so no late-binding here.

// Liveness probe — used by Railway healthcheck and load balancer.
// Public, no auth, no DB call (DB is checked by separate /health/ready if needed).
app.get(
  "/health",
  h({}, async () => ({ ok: true })),
);

// Routes — auth handled per-route via h() declarations
app.route("/api/auth", authRoute);
app.route("/api/tasks", taskRoute);
app.route("/api/chats", createChatsRoute({ nudgeScheduler }));
app.route("/api/users", userRoute);
app.route("/api/api-keys", apiKeyRoute);
app.route("/api/models", modelRoute);
app.route("/api/projects", projectRoute);
app.route("/api/mcp-servers", mcpServerRoute);
app.route("/api/mcp-oauth", mcpOAuthRoute);
app.route("/api/skills", skillRoute);
app.route("/api/credits", creditRoute);
app.route("/api/upload", uploadRoute);
app.route("/api/attachments", attachmentsRoute);
app.route("/api/agents", agentRoute);
app.route("/api/ai", aiTextRoute);
app.route("/api/admin", adminRoute);
app.route("/api/browser-extension", browserExtensionRoute);
app.route("/api/kanban", kanbanRoute);
app.route("/api/deliverables", deliverablesRoute);
app.route(
  "/api/schedules",
  createSchedulesRoute({ scheduleService: scheduleSubsystem.service, fireHandler: scheduleSubsystem.fireHandler }),
);
app.route("/api/teams", createTeamsRoute({ db }));
app.route("/admin/queues", adminQueuesRoute);

const server = serve({ fetch: app.fetch, port: 8001 }, () => {
  logger.info("server.started", { port: 8001 }, "Server running on http://localhost:8001");
});

injectWebSocket(server);

// ── Graceful shutdown ──
// SIGTERM 来自容器编排(Railway / Docker / k8s)做 rolling upgrade 时;SIGINT 是 Ctrl+C。
// 顺序:停周期 timer → 收敛在途 agent 并落库(有界)→ 关 BullMQ 子系统 → exit(0)。
// 不显式关 HTTP 监听器(靠 process.exit);10s 硬上限兜底,防某个 await 卡死退出流程。
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  const startedAt = Date.now();
  logger.info("server.shutting_down", { signal });

  // 硬超时,避免某个 await 卡死整个退出流程
  const hardExitTimer = setTimeout(() => {
    logger.warn(
      "server.shutdown_timeout",
      { durationMs: Date.now() - startedAt },
      "Graceful shutdown exceeded 10s, forcing exit",
    );
    void flushLogger().then(() => process.exit(1));
  }, 10_000);
  if (typeof hardExitTimer.unref === "function") hardExitTimer.unref();

  try {
    // 1. 停周期性 timer(纯 clearInterval,瞬时)。
    taskReconciler.stop();
    teamMemberReaper.stop();

    // 2. 收敛在途 agent 并落库(与用户 Stop 同一路径):各自在下一个 await 点停下,finalize
    // 落库半成品 turn(task 标记 interrupted,不污染 aborted 指标)。这是停机里唯一可能变长
    // 的一段(有界,见 abortAll)。Redis worker 模式下 task 由 worker 自己的 SIGTERM abort;
    // 这里覆盖 inline task 及所有 chat / team-lead / wake turn。drainMs 单独计时对齐宽限期。
    const drainStartedAt = Date.now();
    await Promise.allSettled([
      abortManager.abortAll(SHUTDOWN_ABORT_REASON),
      chatOrchestrator.shutdown(SHUTDOWN_ABORT_REASON),
    ]);
    logger.info("server.agents_drained", { drainMs: Date.now() - drainStartedAt });

    // 3. 关队列子系统(优雅关闭 BullMQ,避免残留 stalled job),然后退出。
    // 不显式 server.close() HTTP 监听器:停机前实例已从 LB 摘流,不会有新连接;而 server.close
    // 会被浏览器的 WS(/ws)/ 任务 SSE 长连接一直拖住(实测卡满硬超时)。process.exit(0) 会
    // 一并关掉监听器和所有连接,在途的非 agent 请求被切断可接受(已摘流)。
    await scheduleSubsystem.stop();
    await nudgeSubsystem.stop();
    logger.info("server.stopped", { durationMs: Date.now() - startedAt });
    await flushLogger();
    process.exit(0);
  } catch (error) {
    logger.error("server.shutdown_failed", { error, durationMs: Date.now() - startedAt });
    await flushLogger();
    process.exit(1);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// Dev-only: send `stop` on stdin to trigger graceful shutdown WITHOUT an OS signal.
// On Windows the console/PowerShell terminates the process on Ctrl+C before the
// async shutdown chain (abort → finalize → DB write) can run, which makes graceful
// shutdown impossible to verify locally. This path invokes the exact same
// shutdown() from an internal stdin event — nothing external races/kills it.
// Works both interactively (type `stop` + Enter) and piped (the test harness
// `scripts/graceful-stop-test.mjs` writes it). Not wired in production.
if (process.env.NODE_ENV !== "production") {
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    if (String(chunk).trim().toLowerCase() === "stop") {
      logger.info("shutdown.stdin_triggered", {});
      void shutdown("stdin");
    }
  });
}

// Crash visibility — without these, an uncaught error (e.g. an AbortError that
// escapes while tearing down an in-flight agent on shutdown) prints to stderr
// and dies WITHOUT touching server.log, so the log just stops mid-sequence. Route
// it through pino (lands in the file) + flush before exiting. uncaughtException
// must still exit — the process state is undefined after one.
process.on("uncaughtException", (error) => {
  logger.error(
    "process.uncaught_exception",
    { error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error) },
    "Uncaught exception",
  );
  void flushLogger().then(() => process.exit(1));
});
process.on("unhandledRejection", (reason) => {
  logger.error(
    "process.unhandled_rejection",
    { reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : String(reason) },
    "Unhandled promise rejection",
  );
});

export { upgradeWebSocket };
export default app;
