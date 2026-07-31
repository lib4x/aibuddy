/**
 * Task runner — the agent execution core, decoupled from transport & host process.
 *
 * `startTaskUiStream` starts one task turn — acquires the lock, persists the
 * inbound message, prepares the sandbox, and returns the transport-neutral
 * `ReadableStream<UIMessageChunk>` whose drain runs the agent loop + finalize. Free of
 * any "how is this consumed / where does it run" concern, so the same function is
 * driven by:
 *   - the API process (task-orchestrator: inline producer + SSE/WS consumer), and
 *   - (Phase 4) a BullMQ worker that produces into the Redis stream buffer.
 *
 * Dependencies are injected via {@link TaskRunDeps} (built once per host by
 * {@link buildTaskRunDeps}) rather than closed over, precisely so a worker process
 * can build its own and call the same code.
 */

import { createUIMessageStream } from "ai";

import {
  AgentStateKey,
  asUIMessages,
  DataPartEvent,
  extractContentForTitle,
  INTERRUPTED_TOOL_ERROR_TEXT,
  terminatePendingToolParts,
  TOOL_NAME_TEAM,
  type AppMessage,
  type AppUIMessage,
  type PlanningMode,
  type ReceivedMessageInput,
  type TaskApprovalMode,
} from "@zapvol/common";
import {
  addSetupReminders,
  AppError,
  buildAgentInstructions,
  buildCompactionDeps,
  createAgentRuntimeService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createCreditService,
  createDeliveryService,
  createKanbanService,
  createKnowledgeService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createRuntimeContext,
  createSandbox,
  createScheduleService,
  createScopedKnowledgeService,
  createTaskService,
  createTitleService,
  createUserMemoryService,
  describeContextLength,
  describeError,
  extractMemories,
  formatErrorLine,
  getSandboxWorkspace,
  injectUserSkills,
  isContextLengthError,
  runAgentLoop,
  saveTurnAnchor,
  seedUploadsIntoSandbox,
  toAgentUIMessageStream,
  toStreamWriter,
  tryAttachToolDiscovery,
  type CompactionDeps,
  type CompactionRepos,
  type ISandbox,
  type JobQueue,
  type MemoryService,
  type RuntimeContext,
  type ScheduleService,
  type StepUsageData,
  type StreamWriter,
} from "@zapvol/backend";

import { isAbortRequested, subscribeAbort } from "@/lib/abort-bus";
import { abortManager, SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import { getQueues } from "@/lib/queues";
import { createR2Client } from "@/lib/r2";
import { acquireTaskLock, releaseTaskLock, startLockHeartbeat } from "@/lib/task-lock";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createBullMQScheduler } from "@/infra/bullmq-scheduler";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { chunksToJson } from "@/infra/ui-chunk-codec";
import { uploadStaging } from "@/infra/upload-staging";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createDeliveryRepository } from "@/repositories/delivery-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createKnowledgeRepository } from "@/repositories/knowledge-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createScheduleRepository } from "@/repositories/schedule-repository";
import { createTaskBudgetRepository } from "@/repositories/task-budget-repository";
import { createCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createCompactionToolRepository } from "@/repositories/task-tool-compaction-repository";
import { indexSearchResources } from "@/services/resource-extractor";

const log = createLogger("task-execution");

/**
 * Injected dependencies for a task run. Built once per host (API process or
 * worker) by {@link buildTaskRunDeps} — so a worker can construct its own and run
 * the exact same code the API does.
 */
export interface TaskRunDeps {
  db: Database;
  jobQueue: JobQueue;
  taskRepo: ReturnType<typeof createTaskRepository>;
  taskService: ReturnType<typeof createTaskService>;
  titleService: ReturnType<typeof createTitleService>;
  preferenceService: ReturnType<typeof createPreferenceService>;
  creditService: ReturnType<typeof createCreditService>;
  kanbanService: ReturnType<typeof createKanbanService>;
  knowledgeService: ReturnType<typeof createKnowledgeService>;
  deliveryService: ReturnType<typeof createDeliveryService>;
  agentService: ReturnType<typeof createAgentService>;
  resourceRepo: ReturnType<typeof createResourceRepository>;
  agentRuntimeService: ReturnType<typeof createAgentRuntimeService>;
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
    creditService: createCreditService(createCreditRepository(db)),
    kanbanService: createKanbanService(createKanbanRepository(db)),
    knowledgeService: createKnowledgeService(createKnowledgeRepository(db)),
    deliveryService: createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client())),
    agentService,
    resourceRepo: createResourceRepository(db),
    agentRuntimeService: createAgentRuntimeService(modelService, agentService, createServerMcpToolProvider(mcpService)),
    scheduleService,
  };
}

/**
 * Module-level factory for the title Promise callback.
 *
 * Why: the title Promise may resolve long after the SSE stream ends. If the
 * `.then(cb)` closure is declared inline, it captures the enclosing lexical scope
 * — which includes `context`, `uiMessages`, and everything else. That pins the
 * heavy RuntimeContext + message history until title generation resolves (1-10s
 * for LLM). Defining the callback here at module scope means the returned closure
 * can only reach its two parameters (`taskId`, `writer`).
 */
function emitTitleWhenReady(titlePromise: Promise<string | null>, taskId: string, writer: StreamWriter): void {
  void titlePromise.then((title) => {
    if (!title) return;
    writer.write({ type: `data-${DataPartEvent.TITLE_UPDATED}`, data: { taskId, title }, transient: true });
  });
}

/** Mutable state shared across execute/onFinish/onError callbacks within a single stream. */
interface ExecutionSession {
  abortController: AbortController;
  streamStartedAt: number;
  stepUsages: StepUsageData[];
  compactionDeps?: CompactionDeps;
  compactionRepos?: CompactionRepos;
  context?: RuntimeContext;
  /** Injected for the turn-end memory-extraction job (rehomed off the runtime context). */
  memoryService?: MemoryService;
  resolvedModelId?: string;
  error?: string;
}

/** Fire-and-forget title generation for new tasks. */
function scheduleTitle(deps: TaskRunDeps, taskId: string, uiMessages: AppMessage[], context: RuntimeContext): void {
  if (uiMessages.length > 1) return;
  const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
  // Delegate to module-level emitter so the Promise callback can't capture
  // `uiMessages` / `firstText` / the surrounding context via closure scope.
  if (context.writer) emitTitleWhenReady(deps.titleService.generateTitle(taskId, firstText), taskId, context.writer);
}

/** Parallel resolution: user tier, agent config (with provider key), subagent defs, sandbox readiness. */
async function buildAgentSetup(
  deps: TaskRunDeps,
  userId: string,
  sandbox: ISandbox,
  modelSlug?: string,
  modelProvider?: string,
  approvalMode?: TaskApprovalMode | null,
  planningMode?: PlanningMode | null,
  hasKnowledge?: boolean,
) {
  const userTier = await deps.creditService.getUserTier(userId);

  const [agentConfig, subagentDefs] = await Promise.all([
    deps.agentRuntimeService.buildRuntimeConfig(userId, userTier, modelSlug, modelProvider, approvalMode, planningMode),
    deps.agentRuntimeService.buildSubagentDefs(userId, userTier, { hasKnowledge }),
    sandbox.ensureReady(),
  ]);

  return { agentConfig, subagentDefs };
}

/**
 * Does an assistant message carry anything worth rendering? Text / reasoning
 * count only when non-empty; tool / file / source parts always count; structural
 * markers (`step-start`) and transient data parts don't. Used to skip persisting
 * an empty assistant turn produced by an early abort (Stop before any output).
 */
function hasRenderableContent(parts: Extract<AppMessage, { role: "assistant" }>["parts"]): boolean {
  return parts.some((part) => {
    switch (part.type) {
      case "text":
      case "reasoning":
        return Boolean(part.text.trim());
      case "step-start":
        return false;
      default:
        return true;
    }
  });
}

async function finalizeExecution(
  deps: TaskRunDeps,
  taskId: string,
  userId: string,
  session: ExecutionSession,
  messages: AppMessage[],
  isAborted: boolean,
  oldAssistantMessage?: AppMessage,
): Promise<void> {
  const lastMessage = messages[messages.length - 1];
  const aiMessage =
    lastMessage?.role === "assistant" ? (lastMessage as Extract<AppMessage, { role: "assistant" }>) : null;

  // Nothing worth persisting — either no assistant message at all, or an assistant
  // message whose parts render nothing. The latter is the early-abort case: user
  // Stop (or shutdown) before the model emitted anything leaves a message shell
  // with `parts: []`. Persisting it paints a meaningless empty bubble that even
  // survives reload. Skip the write; still record the terminal verdict for an
  // aborted turn so the task doesn't linger `isActive=true` (zombie) until the
  // reconciler flips it.
  if (!aiMessage || !hasRenderableContent(aiMessage.parts)) {
    log.warn("assistant.no_content_on_finish", { taskId, hadMessage: Boolean(aiMessage) });
    if (session.abortController.signal.aborted || isAborted) {
      const interrupted = session.abortController.signal.reason === SHUTDOWN_ABORT_REASON;
      await deps.taskService
        .markTurnTerminal(taskId, interrupted ? "interrupted" : "aborted")
        .catch((err) => log.error("task.mark_terminal_failed", { taskId, err }));
    }
    return;
  }

  // Snapshot end-state immediately — releases the AgentLoopResult / StreamTextResult /
  // stepCompactor reference chain. After this call, only the plain local `endState`
  // is kept; the heavy stream objects can be GC'd.
  //
  // 传入 assistantParts 让 afterTurnCheckpoint 在非 HITL pause 路径统一 promote 剩余
  // pending → applied(turn 末 raw 落沙箱供 prevTurn 跨轮使用)。
  // Destructure into locals so background-job closures don't transitively capture the
  // entire ExecutionSession. Matters in inline JobQueue mode (desktop/dev) where the
  // execute closure lives until the job resolves.
  const {
    error,
    resolvedModelId,
    streamStartedAt,
    stepUsages,
    abortController,
    compactionDeps,
    compactionRepos,
    context,
    memoryService,
  } = session;
  const subagentExecs = context?.subagentRecords ?? [];

  const wasAborted = abortController.signal.aborted || isAborted;

  // Stamp the terminal verdict onto the persisted message metadata. Abort WINS
  // over a stray error: a user/parent Stop that lands after the model stream
  // started can surface a "user_cancelled" through onError (setting session.error)
  // even though the turn already carries a clean `abort` part. Persisting that as
  // finishReason:"error" makes the client render a failure instead of a
  // cancellation, so an aborted turn is always stamped `abort` and any error noise
  // is dropped. Only a NON-aborted error is a real failure.
  if (wasAborted) {
    aiMessage.metadata ??= { modelId: resolvedModelId ?? "unknown", createdAt: streamStartedAt };
    aiMessage.metadata.finishReason = "abort";
    aiMessage.metadata.aborted = true;
    aiMessage.metadata.completedAt ??= Date.now();
    delete aiMessage.metadata.error;
  } else if (error) {
    aiMessage.metadata ??= { modelId: resolvedModelId ?? "unknown", createdAt: streamStartedAt };
    aiMessage.metadata.finishReason = "error";
    aiMessage.metadata.error = error;
    aiMessage.metadata.completedAt = Date.now();
  }

  // 优雅 abort 下在途工具停在 input-available 的孤儿 part —— 收尾成终态,否则前端永久 shimmer。
  // 判定与 finalizeTurn 的中断判定同源(signal.aborted || isAborted)。
  if (wasAborted && Array.isArray(aiMessage.parts)) {
    aiMessage.parts = terminatePendingToolParts(aiMessage.parts, INTERRUPTED_TOOL_ERROR_TEXT);
  }

  // Persist message, accumulate usage, update task metadata. Distinguish a
  // server-shutdown interruption (rolling upgrade / deploy) from a user Stop via
  // the abort signal's reason, so the terminal verdict lands as `interrupted`
  // rather than `aborted` — keeps restart churn out of the user-abort metric.
  // Both persist the partial turn identically; only the label differs.
  const interrupted = wasAborted && abortController.signal.reason === SHUTDOWN_ABORT_REASON;
  const { roundUsage, lifecycle } = await deps.taskService.finalizeTurn(
    taskId,
    aiMessage,
    wasAborted,
    oldAssistantMessage,
    interrupted ? "shutdown" : "user",
  );
  if (interrupted) log.info("assistant.interrupted", { taskId, messageId: aiMessage.id });

  // 从 lifecycle 派生事件 kind ——
  // 优先级:aborted > errored > hitl > completed(任意终态都先看是否中断)
  const errored = lifecycle.finishReason === "error";
  const awaiting = lifecycle.awaitingUserInputAt != null;
  const eventKind: "aborted" | "errored" | "hitl" | "completed" = wasAborted
    ? "aborted"
    : errored
      ? "errored"
      : awaiting
        ? "hitl"
        : "completed";

  wsHub.sendToUser(userId, {
    type: "task:event",
    taskId,
    kind: eventKind,
    finishReason: lifecycle.finishReason,
    ...(errored && session.error ? { errorMessage: session.error } : {}),
  });

  // Turn-end compaction (background): writes the cross-turn real-usage anchor for the
  // next turn's preflight. It NEVER writes task_message — no persist. Failure is logged, never fatal.
  if (compactionDeps) {
    await saveTurnAnchor({
      ctx: {
        assistantId: aiMessage.id,
        finalUsage: stepUsages.at(-1)?.usage, // 跨 turn 真实锚(消息已落库)
      },
      deps: compactionDeps,
      repos: compactionRepos,
    }).catch((err) => log.error("compaction.finalize_turn_failed", { taskId, err }));
  }

  // Save execution records (token usage + subagent executions)
  await deps.taskService.saveExecutionRecords(taskId, userId, aiMessage.id, stepUsages, subagentExecs);

  // Credit consumption (background)
  const subagentTokens = subagentExecs.reduce((sum, e) => sum + (e.usage.totalTokens ?? 0), 0);
  const totalTokens = (roundUsage?.totalTokens ?? 0) + subagentTokens;
  if (totalTokens > 0) {
    deps.jobQueue.enqueue(
      "credit.consume",
      { userId, taskId, messageId: aiMessage.id, totalTokens },
      async () => {
        await deps.creditService.consume(userId, taskId, aiMessage.id, totalTokens);
      },
      { jobId: `credit:${taskId}:${aiMessage.id}` },
    );
  }

  // Index search resources (background) — only this turn's assistant message;
  // earlier turns were indexed at their own turn-end.
  deps.jobQueue.enqueue(
    "resource.index",
    { taskId, userId, assistantMessageId: aiMessage.id },
    () => indexSearchResources(aiMessage, userId, taskId, deps.resourceRepo, log),
    { jobId: `resource:${taskId}:${aiMessage.id}` },
  );

  // Memory extraction (background)
  if (memoryService && compactionDeps) {
    const { createModel: compactionCreateModel, compactionModel } = compactionDeps;
    const compactionModelId = compactionModel.id;
    deps.jobQueue.enqueue(
      "memory.extraction",
      {
        taskId,
        userId,
        assistantMessageId: aiMessage.id,
        compactionModelId,
        // BYOK 信号从 compactionDeps 的显式布尔取(userId 现恒为归属,不能再当 BYOK flag)。
        compactionUseUserKey: compactionDeps.useUserKey ?? false,
      },
      () =>
        extractMemories({
          messages,
          memoryService,
          createModel: compactionCreateModel,
          compactionModelId,
          log,
        }),
      { jobId: `memory:${taskId}:${aiMessage.id}` },
    );
  }

  log.info("assistant.persisted", {
    taskId,
    messageId: aiMessage.id,
    steps: stepUsages.length,
    tokens: roundUsage?.totalTokens,
  });
}

/**
 * Start one task turn and return its transport-agnostic UI message stream.
 *
 * Eager on call: acquires the task lock, persists the inbound message, prepares
 * the sandbox, registers abort handling. Lazy on drain: the agent loop runs and
 * finalize fires via `createUIMessageStream`'s execute/onEnd callbacks — so lock
 * release + finalize happen correctly however the caller frames it (SSE / WS /
 * worker-to-store), and independently of whether a client is attached.
 */
export async function startTaskUiStream(
  deps: TaskRunDeps,
  taskId: string,
  userId: string,
  body: ReceivedMessageInput,
): Promise<ReadableStream> {
  // Distributed lock — prevent concurrent execution of the same task.
  // Heartbeat 续约 TTL,进程死亡时 lock 自然过期 → reconciler 检测到僵尸态。
  const lockAcquired = await acquireTaskLock(taskId);
  if (!lockAcquired) throw AppError.conflict("Task is already being processed");
  const stopLockHeartbeat = startLockHeartbeat(taskId);

  try {
    // 1. Load the task row for model/approval/planning binding + credit check.
    // The inbound message is persisted synchronously in `preflightTask` on the
    // request path (so a job that never runs can't lose the user's turn) — NOT here.
    const taskData = await deps.taskRepo.getTaskForExecution(userId, taskId);
    if (!taskData) throw AppError.notFound("Task not found");
    await deps.creditService.checkQuota(userId);

    // 2. Load task data (raw message stream; prefix is rebuilt by buildTurnInput)
    const { uiMessages, assistantMessageId, oldAssistantMessage } = await deps.taskService.loadTaskData(taskId);

    log.info("stream.starting", { taskId, msgCount: uiMessages.length });

    // 3. Execution session — shared mutable state across callbacks.
    const sandbox = createSandbox({ id: taskId });

    // Seed any files the user attached on THIS turn into the sandbox before the
    // agent loop, so `read_file` / shell can reach them at the part's `path`.
    // Uploads were staged at compose time (before the task/sandbox existed);
    // this is where they materialize. Idempotent + best-effort (never aborts).
    if ("message" in body && Array.isArray(body.message.parts)) {
      await seedUploadsIntoSandbox({ sandbox, staging: uploadStaging, userId, parts: body.message.parts, log });
    }
    const session: ExecutionSession = {
      abortController: abortManager.create(taskId),
      streamStartedAt: Date.now(),
      stepUsages: [],
    };

    // Cross-process abort: when this run is in a worker, the API's `abortManager`
    // can't reach it — the abort bus (Redis pub/sub) does. Harmless in the API's
    // own process (abortManager already fires the same controller; abort is
    // idempotent). No-op without Redis. Unsubscribed in onEnd.
    const unsubscribeAbort = subscribeAbort(taskId, () => session.abortController.abort("remote_stop"));

    // Cover the pre-subscribe window: a Stop pressed after enqueue but before this
    // run installed the subscription set only the durable flag (the pub/sub message
    // was dropped, nobody listening). Honor it now so the run doesn't start orphaned.
    if (await isAbortRequested(taskId)) session.abortController.abort("remote_stop");

    // Model is bound to the task (slug + provider), captured at create and
    // immutable — the sole source of truth at run time. Never read per-message
    // metadata, so the model can't change across a task's turns (which would
    // break replayed history / prompt cache / context-window assumptions).
    // buildRuntimeConfig falls back to the tier default when null.
    const modelSlug = taskData.modelSlug ?? undefined;
    const modelProvider = taskData.modelProvider ?? undefined;
    // Approval mode is task-bound too (captured at create, immutable) — same
    // rationale as the model: the tool loadout is part of the cached prompt
    // prefix, so it must not change across a task's turns.
    const approvalMode = taskData.approvalMode ?? undefined;
    // Planning mode is task-bound too (captured at create, immutable) — same cache-prefix
    // rationale as model / approval: which planning tool is injected can't change mid-task.
    const planningMode = taskData.planningMode ?? undefined;
    // Knowledge docs are task-bound too (captured at create, immutable) — the KB
    // map is part of the cached prompt prefix. Scopes the knowledge subagent's
    // visible docs; empty ⇒ the subagent isn't offered this run.
    const knowledgeIds = taskData.knowledgeIds ?? [];
    // 思考档位不再从消息 metadata 读:它是模型行上的属性,由 buildRuntimeConfig 经 resolveModel 派生。

    // 4. Stream —— meta role(压缩标记)不进 AI SDK 的 originalMessages
    return createUIMessageStream<AppUIMessage>({
      originalMessages: asUIMessages(uiMessages),
      generateId: () => assistantMessageId,
      execute: async ({ writer }) => {
        // Setup progress before the context exists: the two pre-context phases stream
        // straight through the writer, because context.writeTransient needs a context —
        // and the context is built ONCE below, after every per-request service resolves,
        // with no post-creation toolDeps mutation (matches chat-execution / desktop).
        // Transient AGENT_INIT has no client consumer; it only signals "stream started".
        writer.write({ type: `data-${DataPartEvent.AGENT_INIT}`, data: {}, transient: true });

        // Kick off MCP connection concurrently with agent setup — it only needs
        // userId + taskId (not agentConfig), so the network-bound connect overlaps
        // tier/config/sandbox/memory resolution instead of serializing after it.
        // connectMcpTools swallows its own errors (returns undefined), so this
        // never rejects; awaited below at the consumption point.
        const mcpToolsPromise = deps.agentRuntimeService.connectMcpTools(userId, taskId);

        // Resolve agent setup (parallel: tier, keys, config, subagents, sandbox)
        writer.write({
          type: `data-${DataPartEvent.AGENT_STATE}`,
          data: { text: AgentStateKey.AGENT_BUILDING, type: "general" },
          transient: true,
        });
        const { agentConfig, subagentDefs } = await buildAgentSetup(
          deps,
          userId,
          sandbox,
          modelSlug,
          modelProvider,
          approvalMode,
          planningMode,
          knowledgeIds.length > 0,
        );

        // Memory service (persistent, cross-session; per-user, fs-backed store owned
        // internally — callers only touch the service, never the storage backend).
        const memoryService = createUserMemoryService({ userId, log });
        const memoryIndex = await memoryService.loadIndex();

        // Build the context ONCE, now that the full per-request tool loadout is known.
        const context = createRuntimeContext({
          taskId,
          userId,
          sandbox,
          writer: toStreamWriter(writer),
        });
        session.context = context;
        // memoryService is needed by the turn-end extraction job (finalizeExecution) — kept on the
        // session (rehomed off the runtime context, which no longer carries injected services).
        session.memoryService = memoryService;
        // wait_and_resume: create a continuation schedule that re-runs this task
        // later with `prompt`. Built from the injected schedule service (present
        // only when Redis is configured); the agent for the new row is the user's
        // first available agent (NOT NULL constraint — continuations reuse the
        // parent task's resolved agent at fire time, so the field is unused then).
        // Closes over context.timezone, so built after the context exists.
        const scheduleService = deps.scheduleService;
        const toolServices = {
          memoryService,
          browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
          kanbanService: deps.kanbanService,
          // Task-scope knowledge to the attached docs so the knowledge subagent (and
          // its tools, reached via task.tool propagation) only ever sees this task's set.
          knowledgeService: createScopedKnowledgeService(deps.knowledgeService, knowledgeIds),
          deliveryService: deps.deliveryService,
          waitAndResume: scheduleService
            ? async (input: { delaySeconds: number; prompt: string }) => {
                const agents = await deps.agentService.list();
                const fallbackAgent = agents[0];
                if (!fallbackAgent) throw new Error("wait_and_resume requires at least one agent in the system");
                const row = await scheduleService.createContinuation({
                  userId,
                  parentTaskId: taskId,
                  agentId: fallbackAgent.id,
                  delaySeconds: input.delaySeconds,
                  prompt: input.prompt,
                  timezone: context.timezone,
                  name: "Task continuation",
                });
                return { scheduleId: row.id, willRunAt: new Date(row.nextRunAt) };
              }
            : undefined,
          subagentDefs,
        };
        session.resolvedModelId = agentConfig.model.id;
        context.workspace = getSandboxWorkspace(sandbox);
        addSetupReminders(context);

        // Page-triggered tasks: notify the extension's side panel that execution has started.
        // Drops silently if the user isn't connected, so this is safe to emit unconditionally.
        browserBridgePool.push(userId, { type: "task_started", taskId });

        scheduleTitle(deps, taskId, uiMessages, context);

        // Strip team tools — team requires idle-await-wake stream lifecycle
        // (Lead stream ends, member event re-spawns a new Lead turn). Task's
        // request-response stream model has no idle state to wake into, so
        // task-orchestrator-driven agents never see team tools regardless of
        // what the tier allows. team is gated to chat-execution-service.
        const toolKeys = agentConfig.toolKeys.filter((k) => k !== TOOL_NAME_TEAM);

        // Build compaction deps
        context.writeTransient(DataPartEvent.AGENT_STATE, {
          text: AgentStateKey.CONTEXT_BUILDING,
          type: "general",
        });
        // Compaction repos — built here (per-env PG impls). 经 runAgentLoop 的 params 注入(不挂 context)。
        const toolCompactionRepo = createCompactionToolRepository(deps.db, "task");
        // Durable snapshot store — cross-turn checkpoint restore.
        const snapshotRepo = createCompactionSnapshotRepository(deps.db, "task");
        // Compaction-budget snapshot writer (server-only admin telemetry); agent-loop saveIfChanged at turn start.
        const taskBudgetRepo = createTaskBudgetRepository(deps.db);
        const compactionRepos = { toolCompactionRepo, snapshotRepo, taskBudgetRepo };
        // Kept on the session so turn-end finalize can write the cross-turn anchor.
        session.compactionRepos = { toolCompactionRepo, snapshotRepo };

        // Engine-agnostic core. Shared with agent-loop's in-loop compactionDeps via buildCompactionDeps —
        // same (config, context) → identical deps, so the turn-end anchor write and the in-loop step
        // compactor can't drift on model / BYOK credential. See its doc for the invariant.
        session.compactionDeps = buildCompactionDeps(agentConfig, context);

        // Await the MCP connection kicked off before agent setup (runs concurrently).
        context.writeTransient(DataPartEvent.AGENT_STATE, {
          text: AgentStateKey.MCP_CONNECTING,
          type: "general",
        });
        const mcpTools = await mcpToolsPromise;
        const mcpServerNames = await deps.agentRuntimeService.getMcpServerNames(taskId);

        tryAttachToolDiscovery(context, mcpTools, toolKeys, mcpServerNames);

        // User-explicit skill activation (`/skill-name` protocol) —— validate names,
        // produce directive reminder; model loads each via view_skill progressively.
        // Failures surface as a reminder block, do not abort the round.
        const injectedMessages = await injectUserSkills({
          messages: uiMessages as AppMessage[],
          context,
          toolKeys,
        });

        // Run one agent round. Cross-tool routing / quality rules live in
        // each tool's own INSTRUCTIONS block (see task.tool.ts,
        // write-todos.tool.ts). The only extra instructions are the operator's
        // global default preference instructions ("" if unset); tasks have no
        // per-conversation override surface yet.
        const preferenceInstructions = await deps.preferenceService.buildInstructions({ userId });
        let runResult: Awaited<ReturnType<typeof runAgentLoop>>;
        try {
          runResult = await runAgentLoop({
            context,
            config: { ...agentConfig, toolKeys },
            input: {
              messages: injectedMessages,
              mcpTools,
              memory: memoryIndex || undefined,
              instructions: buildAgentInstructions({ agentInstructions: preferenceInstructions || undefined }),
            },
            // 本轮 assistant 消息 id(上面 createUIMessageStream 的 generateId 已锁定同一个)——
            // v3 压缩盖进快照的 StepAddress,让 admin「运行时上下文」按 step 精确对齐。
            assistantId: assistantMessageId,
            control: { abortSignal: session.abortController.signal },
            compactionRepos,
            toolServices,
          });
        } catch (error) {
          // Setup 阶段 Stop:instructions / tools 构建被 withDeadline 挂上 abortSignal,
          // 用户(或父级)在模型流开始吐字节之前 Stop,会在这里以 AbortError 抛出。吞掉它
          // 并 return,让 stream 干净收尾 —— onEnd → finalizeExecution 依据
          // abortController.signal.aborted 判定为 "aborted"。若放任它冒泡,会落到
          // createUIMessageStream 的 onError,而 onError 无论如何都会写出一个 error 部件,
          // 使客户端把一次正常的用户停止画成错误态(红 toast + 发送按钮变 ✗)。
          if (session.abortController.signal.aborted) return;
          throw error;
        }
        session.stepUsages = runResult.stepUsages;

        // agent.stream() 已发起,等 LLM 首字节。
        context.writeTransient(DataPartEvent.AGENT_STATE, {
          text: AgentStateKey.AGENT_RUNNING,
          type: "progress",
        });

        writer.merge(
          toAgentUIMessageStream(runResult.agentStream, {
            context,
            modelId: agentConfig.model.id,
            assistantMessageId,
            createdAt: session.streamStartedAt,
            messages: uiMessages as AppMessage[],
          }),
        );
      },

      onEnd: async ({ messages, isAborted }) => {
        try {
          await finalizeExecution(
            deps,
            taskId,
            userId,
            session,
            messages as AppMessage[],
            isAborted,
            oldAssistantMessage,
          );
          if (session.error) {
            browserBridgePool.push(userId, {
              type: "task_failed",
              taskId,
              error: { code: "internal_error", message: session.error },
            });
          } else {
            browserBridgePool.push(userId, { type: "task_completed", taskId });
          }
        } catch (error) {
          log.error("assistant.persist_failed", { taskId, error });
          browserBridgePool.push(userId, {
            type: "task_failed",
            taskId,
            error: { code: "internal_error", message: error instanceof Error ? error.message : String(error) },
          });
        } finally {
          unsubscribeAbort();
          abortManager.remove(taskId);
          void mcpClientManager.disconnect(taskId);
          stopLockHeartbeat();
          await releaseTaskLock(taskId);
        }
      },

      onError: (error) => {
        // 状态机 §8.4.5 D2：context length 超限是结构化错误，给用户友好提示而不是 raw stack
        if (isContextLengthError(error)) {
          const description = describeContextLength(error);
          log.error("compaction.context_length_exceeded", { taskId, ...description.logContext });
          if (!session.error) session.error = description.userMessage;
          return session.error;
        }
        if (!session.error) {
          // Walk the cause chain so jaundice's real reason (e.g. a SocketError
          // behind a bare "terminated") lands in the log instead of just the
          // top-level message.
          log.error("stream.error", { taskId, err: describeError(error) });
          session.error = formatErrorLine(error);
        }
        return session.error;
      },
    });
  } catch (error) {
    // Setup threw before the stream's onEnd could wire up (which is what normally
    // calls remove()). Drop the controller here so its never-resolving `settled`
    // can't make a shutdown `abortAll()` wait out the full hard-exit timer.
    abortManager.remove(taskId);
    stopLockHeartbeat();
    await releaseTaskLock(taskId);
    throw error;
  }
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
 * NOT redundant with the checks inside `startTaskUiStream`: those keep the run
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
  await deps.creditService.checkQuota(userId);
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
  params: { taskId: string; userId: string; body: ReceivedMessageInput },
): Promise<void> {
  const { taskId, userId, body } = params;

  let uiStream: ReadableStream;
  try {
    uiStream = await startTaskUiStream(deps, taskId, userId, body);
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
