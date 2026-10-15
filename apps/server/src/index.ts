import "dotenv/config";

import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { cors } from "hono/cors";

import { setUsageSink } from "@aibuddy/ai";
import { createCreditService, createTaskService, teamServicesRegistry } from "@aibuddy/core";
import { createApp } from "@aibuddy/http";
import { setLogger } from "@aibuddy/logger";

import { abortManager, SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { verifyJwt } from "@/lib/auth-jwt";
import { h } from "@/lib/h";
import { flushLogger, logger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import { initOtel, shutdownOtel } from "@/lib/otel";
import { getQueues } from "@/lib/queues";
import { startRuntimeHeartbeat } from "@/lib/runtime-heartbeat";
import { getUserRoles, getUserPermissions } from "@/lib/user-roles";
import { webOrigins } from "@/lib/web-origins";
import { initAgentRuntime } from "@/bootstrap/agent-runtime";
import { ensureDefaultModelConfigured } from "@/bootstrap/app-settings";
import { db } from "@/db";
import { createBullMQNudgeScheduler } from "@/infra/bullmq-nudge-scheduler";
import { createServerUsageSink } from "@/infra/usage-sink";
import { pinoLogger } from "@/middleware/pino-logger";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import adminRoute from "@/routes/admin";
import adminMonitoringRoute from "@/routes/admin-monitoring";
import aiTextRoute from "@/routes/ai-text";
import attachmentsRoute from "@/routes/attachments";
import authRoute from "@/routes/auth";
import careerRoute from "@/routes/career";
import mcpOAuthRoute from "@/routes/mcp-oauth";
import memoriesRoute from "@/routes/memories";
import taskRoute, { taskOrchestrator } from "@/routes/tasks";
import uploadRoute from "@/routes/upload";
import usageRoute from "@/routes/usage";
import { createVoiceWsHandler } from "@/routes/voice";
import workbenchRoute from "@/routes/workbench";
import { createWsHandler } from "@/routes/ws";
import { serverRepos, serverServices } from "@/service-registry";
import { createChatOrchestrator } from "@/services/chat-orchestrator";
import { buildKnowledgeService } from "@/services/knowledge-wiring";
import { buildNudgeSubsystem } from "@/services/nudge-wiring";
import { buildScheduleSubsystem } from "@/services/schedule-wiring";
import { createTaskReconciler } from "@/services/task-reconciliation";
import { createTaskEvalJudgeJob } from "@/services/task-eval-judge-service";
import { createTeamMemberReaper } from "@/services/team-member-reaper";
import { installTeamWakeBridge } from "@/services/team-wake-bridge";
import { ensureTeamServicesRegistered, recoverActiveMemberStreams } from "@/services/team-wiring";
import { createWsService } from "@/services/ws-service";

// Install the ambient logger (@aibuddy/logger) before any backend code runs.
// Backend modules take their logger via getLogger("module") instead of a
// threaded `log` param; this hands them the pino + AsyncLocalStorage impl.
setLogger(logger);

// Operational tracing (server-only). No-op unless OTEL_TRACES_ENABLED=true.
initOtel("aibuddy-server");

// Tool registry + skill subsystem (process-global). The worker inits these too
// (separate process) via the same helper. This (API) process owns the R2 → DB
// skill-mirror reconcile that feeds the admin list.
initAgentRuntime({ reconcileSystemSkills: true });

// Self-heal the global default model (what server-created scenario/coach tasks bind) — set it if
// unset, re-pick if it points at a gone/disabled model. Admin-set valid values are preserved.
void ensureDefaultModelConfigured({ settings: serverServices.setting, models: serverServices.model });

// Install the model-usage metering sink (product lane). Every model call emitted
// at the @aibuddy/ai boundary lands in `model_usage`; unset would make it a no-op.
// See docs/model-interaction-observability-design.md.
setUsageSink(createServerUsageSink());

// ── Subsystems (built before the app; none need the app instance) ──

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

// LLM-judge job — samples finished tasks and writes async quality verdicts to task_eval.
// Starts 60s after boot, then every 5 min. Fire-and-forget; errors per task are logged
// and don't stop the batch.
const taskEvalJudgeJob = createTaskEvalJudgeJob();
taskEvalJudgeJob.start();

// Task reconciler —— 多实例环境下清理僵尸任务(进程死亡 / 滚动升级残留的 isActive=true 行)。
// 60s 后跑首次,之后每 2 分钟扫一次。操作幂等,多实例并发跑无害。
const taskReconciler = createTaskReconciler({
  taskRepo: createTaskRepository(db),
  log: logger.child({ scope: "task-reconciler" }),
});
taskReconciler.start();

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

// `wait_and_resume` is wired directly inside task-runner (from an injected
// schedule service built off db + the scheduling queue), so no late-binding here.

// Knowledge base — the route lives in @aibuddy/http (createApp). The PG-backed
// service (summarizer + optional binary-conversion pipeline) is composed once in
// knowledge-wiring, shared with the worker's knowledge.convert job.
const knowledgeService = buildKnowledgeService();

// ── App — shared routes + global middleware assembled by createApp (the same
// factory desktop uses). The server mounts its platform-specific routes +
// WebSocket on the returned instance below. ──
const app = createApp({
  authenticate: verifyJwt,
  getUserRoles,
  getUserPermissions,
  // Applied after createApp's built-in request-context: logger → cors.
  middleware: [
    pinoLogger(),
    cors({
      origin: webOrigins,
      credentials: true,
      // /api/auth/get-session 响应会写 set-auth-jwt;不暴露浏览器 JS 读不到
      exposeHeaders: ["set-auth-jwt"],
    }),
  ],
  routes: {
    projectService: serverServices.project,
    userService: serverServices.user,
    preferenceService: serverServices.preference,
    apiKeyService: serverServices.apiKey,
    creditService: serverServices.credit,
    deliveryService: serverServices.delivery,
    agentService: serverServices.agent,
    agentTeamService: serverServices.agentTeam,
    featuredScenarioService: serverServices.featuredScenario,
    agentPromptService: serverServices.agentPrompt,
    modelService: serverServices.model,
    skillService: serverServices.skill,
    mcpService: serverServices.mcp,
    mcpClient: mcpClientManager,
    chatRepo: serverRepos.chat,
    nudgeScheduler,
    scheduleService: scheduleSubsystem.service,
    scheduleFireHandler: scheduleSubsystem.fireHandler,
    getTeamSnapshot: (teamId) => {
      ensureTeamServicesRegistered(db);
      return teamServicesRegistry.get().coordinator.getTeamSnapshot(teamId);
    },
    knowledgeService,
  },
});

const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

// WebSocket route — task + chat streaming.
const wsService = createWsService({ taskOrchestrator, chatExecution: chatOrchestrator });
const wsHandler = createWsHandler(upgradeWebSocket as any, wsService);
app.get("/ws", wsHandler as any);

// ASR proxy — proxies binary frames to Volcengine; API key stays server-side.
app.get("/ws/asr", createVoiceWsHandler(upgradeWebSocket as any) as any);

// Liveness probe — used by Railway healthcheck and load balancer.
// Public, no auth, no DB call (DB is checked by separate /health/ready if needed).
//
// Deliberately just `ok`. The runtime detail this used to return — heap, RSS,
// off-heap, CPU, the container's memory limit, active handles by type — is
// infrastructure detail, and /api/admin/monitoring gates exactly that behind an
// admin role. Serving it unauthenticated here contradicted that for no gain: a
// liveness probe only needs to know the process answers.
app.get(
  "/health",
  h({}, async () => ({ ok: true })),
);

// ── Server-specific routes (not in the shared @aibuddy/http package) ──
app.route("/api/auth", authRoute);
app.route("/api/tasks", taskRoute);
app.route("/api/mcp-oauth", mcpOAuthRoute);
app.route("/api/upload", uploadRoute);
app.route("/api/attachments", attachmentsRoute);
app.route("/api/ai", aiTextRoute);
app.route("/api/admin", adminRoute);
app.route("/api/admin/monitoring", adminMonitoringRoute);
app.route("/api/workbench", workbenchRoute);
app.route("/api/career", careerRoute);
app.route("/api/usage", usageRoute);
app.route("/api/memories", memoriesRoute);

const port = Number(process.env.PORT ?? 8001);
const server = serve({ fetch: app.fetch, port }, () => {
  logger.info("server.started", { port }, `Server running on http://localhost:${port}`);
});

injectWebSocket(server);

// Runtime-health heartbeat — memory + event-loop lag → `runtime.heartbeat` (Loki).
// On by default in prod (compose sets NODE_ENV=production); opt in for local dev
// with RUNTIME_HEARTBEAT=true to avoid heartbeat noise in the dev terminal.
const stopRuntimeHeartbeat =
  process.env.NODE_ENV === "production" || process.env.RUNTIME_HEARTBEAT === "true"
    ? startRuntimeHeartbeat({ publishAs: "api" })
    : null;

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
    stopRuntimeHeartbeat?.();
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
    await shutdownOtel();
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
