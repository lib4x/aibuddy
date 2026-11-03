/**
 * Task runner — the server host of the agent execution core.
 *
 * The transport-neutral turn body (lock → sandbox → context → agent loop → finalize)
 * lives in core's `runTaskTurn`. This file is the SERVER host: it builds the per-host
 * dependency bag ({@link buildTaskRunDeps}) — PG repos, R2, Redis-backed lock / abort /
 * stream buffer, WS event push, credit + resource-index background jobs — and adapts
 * the server's ambient singletons into the ports `runTaskTurn` expects.
 *
 * `runTaskTurnAsUIStream` returns the transport-neutral `ReadableStream<UIMessageChunk>` whose
 * drain runs the agent loop + finalize. Free of any "how is this consumed / where does it
 * run" concern, so the same function is driven by the API process (task-orchestrator) and
 * the BullMQ worker (runTaskToStore) alike.
 *
 * Dependencies are injected via {@link TaskRunDeps} (built once per host by
 * {@link buildTaskRunDeps}) rather than closed over, precisely so a worker process can
 * build its own and call the same code.
 */

import type { ReceivedMessageInput } from "@aibuddy/common";
import {
  AppError,
  chunksToJson,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createCreditService,
  createDeliveryService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createScheduleService,
  createTaskService,
  createTitleService,
  runTaskTurn,
  type AgentConfigService,
  type AgentService,
  type CreditService,
  type DeliveryService,
  type JobQueue,
  type PreferenceService,
  type ResourceRepository,
  type RunTaskTurnDeps,
  type Scenario,
  type ScenarioDescriptor,
  type ScheduleService,
  type TaskLock,
  type TaskRepository,
  type TaskService,
  type TitleService,
} from "@aibuddy/core";
import { createKnowledgeService, type KnowledgeService } from "@aibuddy/knowledge";
import {
  createMatchingService,
  createWorkbenchService,
  type MatchingService,
  type WorkbenchService,
} from "@aibuddy/workbench";

import { isAbortRequested, subscribeAbort } from "@/lib/abort-bus";
import { abortManager, SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { BILLING_MODE, BILLING_PER_ROUND, CREDIT_VALUE } from "@/lib/billing-config";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import { getQueues } from "@/lib/queues";
import { createR2Client } from "@/lib/r2";
import { acquireTaskLock, releaseTaskLock, startLockHeartbeat } from "@/lib/task-lock";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { createBullMQScheduler } from "@/infra/bullmq-scheduler";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { stagedUploads } from "@/infra/upload-staging";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createDeliveryRepository } from "@/repositories/delivery-repository";
import { createKnowledgeRepository } from "@/repositories/knowledge-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createScheduleRepository } from "@/repositories/schedule-repository";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createTaskActivityRepository } from "@/repositories/task-activity-repository";
import { createTaskBudgetRepository } from "@/repositories/task-budget-repository";
import { createCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createCompactionToolRepository } from "@/repositories/task-tool-compaction-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { createBillingService, type BillingService } from "@/services/billing-service";
import { indexSearchResources } from "@/services/resource-extractor";
import { rehydrateScenario } from "@/services/scenario-registry";
import { startTaskExecution } from "@/services/task-execution-tracker";

const log = createLogger("task-execution");

/**
 * Injected dependencies for a task run. Built once per host (API process or
 * worker) by {@link buildTaskRunDeps} — so a worker can construct its own and run
 * the exact same code the API does.
 */
export interface TaskRunDeps {
  db: Database;
  jobQueue: JobQueue;
  taskRepo: TaskRepository;
  taskService: TaskService;
  titleService: TitleService;
  preferenceService: PreferenceService;
  creditService: CreditService;
  /** Cost-based billing (per-model). Used when `BILLING_MODE=cost`; else the flat `creditService` path. */
  billingService: BillingService;
  knowledgeService: KnowledgeService;
  workbenchService: WorkbenchService;
  matchingService: MatchingService;
  deliveryService: DeliveryService;
  agentService: AgentService;
  resourceRepo: ResourceRepository;
  agentConfigService: AgentConfigService;
  /**
   * Powers the `wait_and_resume` tool (creates a continuation schedule). Built
   * directly from db + the scheduling queue — undefined when Redis is absent, so
   * the tool is simply omitted rather than silently creating schedules that never
   * fire. Present in both the API and the worker (each builds its own).
   */
  scheduleService: ScheduleService | undefined;
}

/** Construct the per-host task-run dependency bag. */
export function buildTaskRunDeps(db: Database, jobQueue: JobQueue): TaskRunDeps {
  const taskRepo = createTaskRepository(db);
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const modelService = createModelService(createModelRepository(db), apiKeyService);
  const mcpService = createMcpService(createMcpRepository(db), createServerOAuthTokenRefresher(), injectCredentials);
  const agentService = createAgentService(createAgentRepository(db));
  const creditService = createCreditService(createCreditRepository(db));

  // Scheduling requires Redis; without the queue there is no scheduler to fire a
  // continuation, so leave the service undefined (wait_and_resume omitted).
  const queues = getQueues();
  const scheduleService = queues
    ? createScheduleService(createScheduleRepository(db), createBullMQScheduler(queues.scheduling))
    : undefined;

  return {
    db,
    jobQueue,
    taskRepo,
    taskService: createTaskService(taskRepo),
    titleService: createTitleService(taskRepo),
    preferenceService: createPreferenceService(createPreferenceRepository(db)),
    creditService,
    billingService: createBillingService({ credit: creditService, modelService, creditValue: CREDIT_VALUE }),
    knowledgeService: createKnowledgeService(createKnowledgeRepository(db)),
    workbenchService: createWorkbenchService(createWorkbenchRepository(db)),
    matchingService: createMatchingService({
      candidates: createCandidateRepository(db),
      jobs: createJobRepository(db),
      matches: createJobMatchRepository(db),
    }),
    deliveryService: createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client())),
    agentService,
    resourceRepo: createResourceRepository(db),
    agentConfigService: createAgentConfigService(modelService, agentService, createServerMcpToolProvider(mcpService)),
    scheduleService,
  };
}

/**
 * Server `TaskLock` — the Redis distributed lock plus its heartbeat, folded behind
 * core's acquire/release port. `acquire` starts the TTL heartbeat when the lock is
 * won; `release` stops it and drops the key. Heartbeat stop fns are tracked per
 * taskId (at most one active run per task, guaranteed by the lock itself).
 */
function createServerTaskLock(): TaskLock {
  const heartbeatStops = new Map<string, () => void>();
  return {
    async acquire(taskId) {
      const acquired = await acquireTaskLock(taskId);
      if (acquired) heartbeatStops.set(taskId, startLockHeartbeat(taskId));
      return acquired;
    },
    async release(taskId) {
      heartbeatStops.get(taskId)?.();
      heartbeatStops.delete(taskId);
      await releaseTaskLock(taskId);
    },
  };
}

const serverTaskLock = createServerTaskLock();

/**
 * Adapt the server's ambient singletons + injected services into core's `runTaskTurn` ports.
 */
function toRunTaskTurnDeps(deps: TaskRunDeps): RunTaskTurnDeps {
  return {
    // Services
    taskService: deps.taskService,
    titleService: deps.titleService,
    agentConfigService: deps.agentConfigService,
    jobQueue: deps.jobQueue,
    control: {
      taskLock: serverTaskLock,
      abortRegistry: abortManager,
      remoteAbort: { subscribe: subscribeAbort, isRequested: isAbortRequested },
    },
    policy: {
      resolveTier: (userId) => deps.creditService.getUserTier(userId),
      checkQuota: (userId) => deps.creditService.assertQuota(userId),
    },
    context: {
      compactionRepos: {
        toolCompactionRepo: createCompactionToolRepository(deps.db, "task"),
        snapshotRepo: createCompactionSnapshotRepository(deps.db, "task"),
        taskBudgetRepo: createTaskBudgetRepository(deps.db),
      },
      stagedUploads,
      preferenceService: deps.preferenceService,
    },
    // Tool-capability services (server enables all)
    capabilities: {
      deliveryService: deps.deliveryService,
      knowledgeService: deps.knowledgeService,
      workbenchService: deps.workbenchService,
      matchingService: deps.matchingService,
      scheduleService: deps.scheduleService,
    },
    // Static feature toggles (server enables all)
    options: { withMcp: true, withSubagents: true, shutdownAbortReason: SHUTDOWN_ABORT_REASON },
    lifecycle: {
      onExecutionStart: (taskId, _userId, messageId) =>
        startTaskExecution(createTaskActivityRepository(deps.db), taskId, messageId),
      onCleanup: (taskId) => void mcpClientManager.disconnect(taskId),
      onTaskEvent: (taskId, userId, event) => {
        wsHub.sendToUser(userId, {
          type: "task:event",
          taskId,
          kind: event.kind,
          finishReason: event.finishReason,
          ...(event.errorMessage ? { errorMessage: event.errorMessage } : {}),
        });
      },
      onFinalized: ({ taskId, userId, assistantMessage, roundUsage, priorTokens, mainUsage, subagentExecs }) => {
        // Credit consumption — this turn's tokens + subagents.
        const subagentTokens = subagentExecs.reduce((sum, e) => sum + (e.usage.totalTokens ?? 0), 0);
        const cumulativeTokens = roundUsage?.totalTokens ?? 0;
        // Per-round billing (flag): key each round by the cumulative total so a HITL resume
        // (same messageId) bills once instead of no-op'ing on the message-level referenceId.
        const refKey = BILLING_PER_ROUND ? `${assistantMessage.id}:${cumulativeTokens}` : assistantMessage.id;

        if (BILLING_MODE === "cost") {
          // Cost-based: per-model cost of THIS round's main usage + subagents → credits.
          // Inline fire-and-forget (like chat's consumeCredit); metering/billing never blocks.
          const entries = [
            ...mainUsage,
            ...subagentExecs.map((e) => ({
              modelId: e.def.model.id,
              inputTokens: e.usage.inputTokens ?? 0,
              outputTokens: e.usage.outputTokens ?? 0,
              cacheReadTokens: e.usage.inputTokenDetails?.cacheReadTokens,
              cacheWriteTokens: e.usage.inputTokenDetails?.cacheWriteTokens,
            })),
          ];
          void deps.billingService
            .chargeUsage(userId, taskId, refKey, entries, "task")
            .catch((err) => log.error("billing.charge_failed", { taskId, refKey, error: err }));
        } else {
          // Flat (legacy): tokens/creditRate via the background credit-consume job. Per-round
          // delta when the flag is on, else the message total (byte-identical to old behavior).
          const chargeTokens = BILLING_PER_ROUND ? Math.max(0, cumulativeTokens - priorTokens) : cumulativeTokens;
          const totalTokens = chargeTokens + subagentTokens;
          if (totalTokens > 0) {
            deps.jobQueue.enqueue(
              "credit.consume",
              { userId, taskId, messageId: refKey, totalTokens },
              async () => {
                await deps.creditService.consume(userId, taskId, refKey, totalTokens);
              },
              { jobId: `credit:${taskId}:${refKey}` },
            );
          }
        }

        // Index search resources (background) — only this turn's assistant message;
        // earlier turns were indexed at their own turn-end.
        deps.jobQueue.enqueue(
          "resource.index",
          { taskId, userId, assistantMessageId: assistantMessage.id },
          () => indexSearchResources(assistantMessage, userId, taskId, deps.resourceRepo, log),
          { jobId: `resource:${taskId}:${assistantMessage.id}` },
        );
      },
    },
    log,
  };
}

/**
 * Start one task turn and return its transport-agnostic UI message stream.
 *
 * Thin server wrapper over core's {@link runTaskTurn}: it only adapts the server's
 * ambient singletons + injected services into the turn's ports (see
 * {@link toRunTaskTurnDeps}). All setup / loop / finalize logic lives in core.
 */
/**
 * Resolve the scenario for a turn. An explicit scenario (coach streaming route /
 * `spawnScenarioTask`) always wins; otherwise rehydrate it from the `{ kind, bindings }`
 * descriptor persisted on the task row. This is the single choke point that makes a run's
 * scenario DURABLE — every path (inline SSE, WS, and the BullMQ worker) funnels through
 * `runTaskTurnAsUIStream`, so a coach turn arriving via the normal endpoint / reload / resume /
 * worker still runs under its scenario instead of the base loadout.
 */
async function resolveScenario(
  deps: TaskRunDeps,
  taskId: string,
  userId: string,
  explicit?: Scenario,
): Promise<Scenario | undefined> {
  if (explicit) return explicit;
  const task = await deps.taskRepo.getTaskForExecution(userId, taskId);
  const descriptor = task?.metadata?.scenario;
  if (!descriptor || typeof descriptor !== "object") return undefined;
  const { kind, bindings } = descriptor as Partial<ScenarioDescriptor>;
  if (typeof kind !== "string" || typeof bindings !== "object" || bindings === null) return undefined;
  return rehydrateScenario({ kind, bindings: bindings as Record<string, string> });
}

export async function runTaskTurnAsUIStream(
  deps: TaskRunDeps,
  taskId: string,
  userId: string,
  body: ReceivedMessageInput,
  scenario?: Scenario,
): Promise<ReadableStream> {
  const resolved = await resolveScenario(deps, taskId, userId, scenario);
  return runTaskTurn(toRunTaskTurnDeps(deps), { taskId, userId, body, scenario: resolved });
}

/**
 * Pre-flight run synchronously in the request handler (before the run is
 * enqueued), so ownership / not-found / credit-quota surface as proper HTTP
 * errors. The agent run itself is enqueued and can only report failures through
 * the stream, so these cheap, user-facing checks stay on the request path.
 *
 * Persists the inbound message HERE, on the request path, rather than inside the
 * enqueued run: a job that is dropped / never picked up must not silently lose
 * the user's turn. The run's `loadTaskData` then reads the already-saved message.
 *
 * NOT redundant with the checks inside `runTaskTurn`: those keep the run
 * self-contained for the worker; this one fails fast with a 4xx and owns the
 * durable write.
 */
export async function preflightTask(
  deps: TaskRunDeps,
  taskId: string,
  userId: string,
  body: ReceivedMessageInput,
): Promise<void> {
  const taskData = await deps.taskRepo.getTaskForExecution(userId, taskId);
  if (!taskData) throw AppError.notFound("Task not found");
  await deps.creditService.assertQuota(userId);
  await deps.taskService.saveReceivedMessage(taskId, body, taskData.messageCount);
}

/**
 * The producer half: build the agent stream for one turn and drain it fully into
 * the Redis stream buffer (awaited). Called by the inline enqueue closure (API
 * process) and the BullMQ worker's `processTaskRun` — the same code either way.
 * Resolves when the agent stream ends (terminal written), so a BullMQ job
 * completes exactly then.
 */
export async function runTaskToStore(
  deps: TaskRunDeps,
  params: { taskId: string; userId: string; body: ReceivedMessageInput; scenario?: Scenario },
): Promise<void> {
  const { taskId, userId, body, scenario } = params;

  let uiStream: ReadableStream;
  try {
    uiStream = await runTaskTurnAsUIStream(deps, taskId, userId, body, scenario);
  } catch (err) {
    // Lock conflict → another run for this task is already active (e.g. a
    // duplicate submit / retry). That's not a job failure: no-op so BullMQ
    // doesn't mark the job failed and fire the failure webhook. All other
    // errors propagate to the job runner as usual.
    if (err instanceof AppError && err.status === 409) {
      log.warn("task.run_skipped_locked", { taskId });
      return;
    }
    throw err;
  }

  const streamBuffer = getStreamBuffer();
  if (!streamBuffer) {
    // Defensive: a run with no buffer (execute only enqueues when one exists).
    // Drain to drive the agent to completion + finalize; discard the output.
    const reader = uiStream.getReader();
    try {
      for (;;) {
        const { done } = await reader.read();
        if (done) break;
      }
    } finally {
      reader.releaseLock();
    }
    return;
  }

  await streamBuffer.produce(taskId, chunksToJson(uiStream));
}
