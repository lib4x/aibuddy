import "dotenv/config";

import path from "node:path";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { Hono } from "hono";
import { cors } from "hono/cors";

import {
  createAgentService,
  createCreditService,
  createFsSkillStorage,
  createInMemorySkillMetaCache,
  createTaskService,
  initToolRegistry,
  setLogger,
  skillRegistry,
  type SkillMetaCache,
  type SkillMetadata,
  type SkillStorage,
} from "@zapvol/backend";

import { globalErrorHandler } from "@/lib/error-handler";
import { h } from "@/lib/h";
import { logger } from "@/lib/logger";
import { getQueues } from "@/lib/queues";
import { createR2Client } from "@/lib/r2";
import { getRedisClient } from "@/lib/redis";
import { RequestContext } from "@/lib/request-context";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createDevBrowserPairingValidator } from "@/infra/browser-pairing";
import { createBullMQNudgeScheduler } from "@/infra/bullmq-nudge-scheduler";
import { createR2SkillStorage } from "@/infra/r2-skill-storage";
import { createRedisSkillMetaCache } from "@/infra/redis-skill-meta-cache";
import { pinoLogger } from "@/middleware/pino-logger";
import { requestContext } from "@/middleware/request-context";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createSkillRepository } from "@/repositories/skill-repository";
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
import { createChatExecutionService } from "@/services/chat-execution-service";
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

// Register core tools at startup (before any request handling)
initToolRegistry();

// Wire the skill subsystem. Prefer R2 + Redis when both are configured;
// fall back to local FS + in-memory cache for dev (so `pnpm dev:server`
// works without R2 / Redis env vars).
function buildSkillStorage(): SkillStorage {
  const r2 = createR2Client();
  if (r2.enabled) {
    logger.info("skill.storage", { backend: "r2" });
    return createR2SkillStorage(r2);
  }
  const systemDir = process.env.SKILLS_DIR ?? path.resolve(process.cwd(), "../../skills");
  const userBaseDir = path.join(process.cwd(), "data", "user-skills");
  logger.info("skill.storage", { backend: "fs", systemDir, userBaseDir });
  return createFsSkillStorage({ systemDir, userBaseDir });
}

function buildSkillMetaCache(): SkillMetaCache<SkillMetadata> {
  const redis = getRedisClient();
  if (redis) {
    logger.info("skill.cache", { backend: "redis" });
    return createRedisSkillMetaCache(redis);
  }
  logger.info("skill.cache", { backend: "memory" });
  return createInMemorySkillMetaCache<SkillMetadata>();
}

// systemFlagsProvider — exposes the admin-disabled-set so registry can filter
// at read time. A short-lived per-call DB query; if the table grows large
// enough to matter we can layer Redis caching on top of it later.
const skillRepoForFlags = createSkillRepository(db);
skillRegistry.configure({
  storage: buildSkillStorage(),
  cache: buildSkillMetaCache(),
  systemFlagsProvider: () => skillRepoForFlags.listGloballyDisabledSystemSkills(),
  logger,
});

// Pre-warm system skills so the first agent round doesn't pay R2 latency,
// then reconcile R2 → `system_skill_setting` so the admin list (which reads
// the DB mirror) catches up to anything CI / rclone published out-of-band
// since the last boot. Failures are swallowed — admin can always click
// "Refresh" in the UI to retry.
void (async () => {
  await skillRegistry.init({ kind: "system" });
  try {
    const metas = await skillRegistry.listMetas({ kind: "system" }, { fresh: true });
    await skillRepoForFlags.reconcileSystemSkills(
      metas.map((m) => ({
        name: m.name,
        description: m.description,
        descriptionZh: m.descriptionZh ?? null,
        minTier: m.minTier ?? null,
        uploadedBy: null,
      })),
    );
    logger.info("skill.boot_reconciled", { count: metas.length });
  } catch (err) {
    logger.warn(
      "skill.boot_reconcile_failed",
      { error: err instanceof Error ? err.message : String(err) },
      "system skill mirror reconcile failed at boot",
    );
  }
})();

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
const chatExecution = createChatExecutionService({ nudgeScheduler });

// WebSocket route — must be registered before other routes
const wsService = createWsService({ taskOrchestrator, chatExecution });
const wsHandler = createWsHandler(upgradeWebSocket as any, wsService);
app.get("/ws", wsHandler as any);

// Team→chat wake bridge. Subscribes to team events and re-triggers Lead
// turns in the host conversation when a member event warrants attention.
// Must be installed after chatExecution is created, before any team can
// emit events (which requires team-services init). The bridge eagerly
// initializes team services as a side effect.
installTeamWakeBridge({ db, chatExecution });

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
const nudgeSubsystem = buildNudgeSubsystem({ chatExecutionService: chatExecution });
void nudgeSubsystem.start();

// Task reconciler —— 多实例环境下清理僵尸任务(进程死亡 / 滚动升级残留的 isActive=true 行)。
// 60s 后跑首次,之后每 2 分钟扫一次。操作幂等,多实例并发跑无害。
const taskReconciler = createTaskReconciler({
  taskRepo: createTaskRepository(db),
  log: logger.child({ scope: "task-reconciler" }),
});
taskReconciler.start();

// Wire `wait_and_resume` agent tool: per-request factory closes over the
// schedule subsystem's service. agentId for the new schedule row is sourced
// from the user's first available agent (NOT NULL constraint), since
// continuation schedules don't actually use that field at fire time — the
// continuation reuses the parent task's resolved agent.
const agentServiceForContinuation = createAgentService(createAgentRepository(db));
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
// 顺序:停 reconciler 周期 → 停 schedule 子系统(BullMQ Worker close 会等正在消费的 job)
// → 关 HTTP/WS server。10s 硬上限保护进程被永远卡住。
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("server.shutting_down", { signal });

  // 硬超时,避免某个 await 卡死整个退出流程
  const hardExitTimer = setTimeout(() => {
    logger.warn("server.shutdown_timeout", {}, "Graceful shutdown exceeded 10s, forcing exit");
    process.exit(1);
  }, 10_000);
  if (typeof hardExitTimer.unref === "function") hardExitTimer.unref();

  try {
    taskReconciler.stop();
    teamMemberReaper.stop();
    await scheduleSubsystem.stop();
    await nudgeSubsystem.stop();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    logger.info("server.stopped", {});
    process.exit(0);
  } catch (error) {
    logger.error("server.shutdown_failed", { error });
    process.exit(1);
  }
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

export { upgradeWebSocket };
export default app;
