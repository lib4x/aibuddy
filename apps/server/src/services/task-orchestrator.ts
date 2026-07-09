/**
 * Task execution service — transport-agnostic streaming orchestration.
 *
 * `buildUiStream` produces a transport-neutral `ReadableStream<UIMessageChunk>`.
 * `execute` wraps it for SSE (HTTP response + Redis resume buffering); `executeWs`
 * pipes the same stream as JSON frames over a caller-provided sender.
 *
 * Delegates persistence to @zapvol/backend shared TaskOrchestrator.
 * Handles: distributed lock, Redis stream resume, MCP client lifecycle, abort management.
 */

import { createUIMessageStream, createUIMessageStreamResponse } from "ai";

import {
  AgentStateKey,
  asUIMessages,
  DataPartEvent,
  extractContentForTitle,
  isReasoningEffort,
  terminalizePendingToolParts,
  TOOL_NAME_TEAM,
  type AppMessage,
  type AppUIMessage,
  type CompactionEngineKind,
  type ReasoningEffort,
  type ReceivedMessageInput,
  type TaskApprovalMode,
  type WsServerMessage,
} from "@zapvol/common";
// NOTE: TOOL_NAME_TEAM is imported above only to filter it out of toolKeys —
// task-orchestrator never exposes the team toolkit to agents. Team is a
// chat-channel-only capability (see chat-execution-service.ts) because it
// requires the idle-await-wake stream lifecycle, which task's request-response
// stream model cannot host.
import {
  addBaselineReminder,
  AppError,
  applyContextWorkspace,
  attachToolDiscoveryPool,
  buildCompactionDeps,
  createAgentRuntimeService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createCreditService,
  createKanbanService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createRuntimeContext,
  createSandbox,
  createTaskService,
  createTitleService,
  createUserMemoryService,
  describeContextLength,
  describeError,
  extractMemories,
  finalizeTurnCompaction,
  formatErrorLine,
  injectUserSkills,
  isContextLengthError,
  runAgentLoop,
  seedUploadsIntoSandbox,
  toAgentUIMessageStream,
  toStreamWriter,
  type CompactionDeps,
  type CompactionRepos,
  type ISandbox,
  type JobQueue,
  type MemoryService,
  type RuntimeContext,
  type StepUsageData,
  type StreamWriter,
} from "@zapvol/backend";

import { abortManager } from "@/lib/abort-manager";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import { getRedisClients } from "@/lib/redis";
import {
  createResumableStreamContext,
  type ResumableStreamContext,
  type ResumableStreamStatus,
} from "@/lib/resumable-stream";
import { acquireTaskLock, releaseTaskLock, startLockHeartbeat } from "@/lib/task-lock";
import type { AuthUser } from "@/lib/types";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { uploadStaging } from "@/infra/upload-staging";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createTaskBudgetRepository } from "@/repositories/task-budget-repository";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
import { createTaskCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createTaskToolCompactionRepository } from "@/repositories/task-tool-compaction-repository";
import { indexSearchResources } from "@/services/resource-extractor";

const log = createLogger("task-execution");

/**
 * Module-level factory for the title Promise callback.
 *
 * Why: the title Promise may resolve long after the SSE stream ends. If the
 * `.then(cb)` closure is declared inline inside `scheduleTitle` / execute, it
 * captures the enclosing lexical scope — which includes `context`, `uiMessages`,
 * `session`, and everything else. That pins the heavy RuntimeContext + message
 * history until title generation resolves (1-10s for LLM).
 *
 * Defining the callback here at module scope means the returned closure can
 * only reach its two parameters (`taskId`, `writer`). When stream ends and
 * session goes out of scope, nothing is retained besides the tiny closure.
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

/**
 * Per-request factory used to build the `waitAndResume` tool service (passed to runAgentLoop's toolServices).
 * Late-bound via {@link setWaitAndResumeFactory} after the schedule subsystem
 * is wired (orchestrator is constructed first; subsystem reads orchestrator).
 */
export type WaitAndResumeFactory = (
  perReq: { userId: string; taskId: string; timezone: string },
  input: { delaySeconds: number; prompt: string },
) => Promise<{ scheduleId: string; willRunAt: Date }>;

export function createTaskOrchestrator(db: Database, jobQueue: JobQueue) {
  let waitAndResumeFactory: WaitAndResumeFactory | null = null;

  const taskRepo = createTaskRepository(db);
  const taskService = createTaskService(taskRepo);
  const titleService = createTitleService(taskRepo);
  const preferenceService = createPreferenceService(createPreferenceRepository(db));
  const creditService = createCreditService(createCreditRepository(db));
  const agentService = createAgentService(createAgentRepository(db));
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const kanbanService = createKanbanService(createKanbanRepository(db));
  const modelService = createModelService(createModelRepository(db), apiKeyService);
  const mcpService = createMcpService(createMcpRepository(db), createServerOAuthTokenRefresher(), injectCredentials);
  const resourceRepo = createResourceRepository(db);
  const agentRuntimeService = createAgentRuntimeService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
  );

  // ── Private helpers ──

  function getResumableStreamContext(): ResumableStreamContext | null {
    const redis = getRedisClients();
    if (!redis) return null;
    return createResumableStreamContext({
      redis: { publisher: redis.publisher, subscriber: redis.subscriber },
    });
  }

  /** Fire-and-forget title generation for new tasks. */
  function scheduleTitle(taskId: string, uiMessages: AppMessage[], context: RuntimeContext): void {
    if (uiMessages.length > 1) return;
    const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
    // Delegate to module-level emitter so the Promise callback can't capture
    // `uiMessages` / `firstText` / the surrounding context via closure scope.
    if (context.writer) emitTitleWhenReady(titleService.generateTitle(taskId, firstText), taskId, context.writer);
  }

  /** Parallel resolution: user tier, agent config (with provider key), subagent defs, sandbox readiness. */
  async function buildAgentSetup(
    userId: string,
    sandbox: ISandbox,
    modelSlug?: string,
    modelProvider?: string,
    approvalMode?: TaskApprovalMode | null,
    compactionEngine?: CompactionEngineKind | null,
    reasoning?: ReasoningEffort | null,
  ) {
    const userTier = await creditService.getUserTier(userId);

    const [agentConfig, subagentDefs] = await Promise.all([
      agentRuntimeService.buildRuntimeConfig(
        userId,
        userTier,
        modelSlug,
        modelProvider,
        approvalMode,
        compactionEngine,
        reasoning,
      ),
      agentRuntimeService.buildSubagentDefs(userId, userTier),
      sandbox.ensureReady(),
    ]);

    return { agentConfig, subagentDefs };
  }

  /**
   *
   * @param taskId
   * @param userId
   * @param session
   * @param messages
   * @param isAborted
   * @param oldAssistantMessage
   */
  async function finalizeExecution(
    taskId: string,
    userId: string,
    session: ExecutionSession,
    messages: AppMessage[],
    isAborted: boolean,
    oldAssistantMessage?: AppMessage,
  ): Promise<void> {
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== "assistant") {
      log.warn("assistant.no_message_on_finish", { taskId });
      return;
    }

    const aiMessage = lastMessage as Extract<AppMessage, { role: "assistant" }>;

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

    // Merge error info into metadata if stream errored
    if (error) {
      aiMessage.metadata ??= {
        modelId: resolvedModelId ?? "unknown",
        createdAt: streamStartedAt,
      };
      aiMessage.metadata.finishReason = "error";
      aiMessage.metadata.error = error;
      aiMessage.metadata.completedAt = Date.now();
    }

    // 优雅 abort 下在途工具停在 input-available 的孤儿 part —— 收尾成终态,否则前端永久 shimmer。
    // 判定与下方 wasAborted / finalizeTurn 的中断判定同源(signal.aborted || isAborted)。
    if ((abortController.signal.aborted || isAborted) && Array.isArray(aiMessage.parts)) {
      aiMessage.parts = terminalizePendingToolParts(aiMessage.parts, "Cancelled");
    }

    // Persist message, accumulate usage, update task metadata
    const { roundUsage, lifecycle } = await taskService.finalizeTurn(
      taskId,
      aiMessage,
      abortController.signal.aborted || isAborted,
      oldAssistantMessage,
    );

    // 从 lifecycle 派生事件 kind ——
    // 优先级:aborted > errored > hitl > completed(任意终态都先看是否中断)
    const wasAborted = abortController.signal.aborted || isAborted;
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

    // Turn-end compaction (background): the rolling engine enqueues the summarization job
    // that writes task_compaction. It NEVER writes task_message — no persist.
    // Failure is logged, never fatal.
    if (compactionDeps) {
      await finalizeTurnCompaction({
        deps: compactionDeps,
        repos: compactionRepos,
        ctx: {
          assistantId: aiMessage.id,
          jobQueue,
          finalUsage: stepUsages.at(-1)?.usage, // v3 跨 turn 真实锚(消息已落库)
        },
      }).catch((err) => log.error("compaction.finalize_turn_failed", { taskId, err }));
    }

    // Save execution records (token usage + subagent executions)
    await taskService.saveExecutionRecords(taskId, userId, aiMessage.id, stepUsages, subagentExecs);

    // Credit consumption (background)
    const subagentTokens = subagentExecs.reduce((sum, e) => sum + (e.usage.totalTokens ?? 0), 0);
    const totalTokens = (roundUsage?.totalTokens ?? 0) + subagentTokens;
    if (totalTokens > 0) {
      jobQueue.enqueue(
        "credit.consume",
        { userId, taskId, messageId: aiMessage.id, totalTokens },
        async () => {
          await creditService.consume(userId, taskId, aiMessage.id, totalTokens);
        },
        { jobId: `credit:${taskId}:${aiMessage.id}` },
      );
    }

    // Index search resources (background) — only this turn's assistant message;
    // earlier turns were indexed at their own turn-end.
    jobQueue.enqueue(
      "resource.index",
      { taskId, userId, assistantMessageId: aiMessage.id },
      () => indexSearchResources(aiMessage, userId, taskId, resourceRepo, log),
      { jobId: `resource:${taskId}:${aiMessage.id}` },
    );

    // Memory extraction (background)
    if (memoryService && compactionDeps) {
      const { createModel: compactionCreateModel, compactionModel } = compactionDeps;
      const compactionModelId = compactionModel.id;
      jobQueue.enqueue(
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
   * Build the transport-agnostic UI message stream for a task run.
   *
   * Identical setup (lock, task load, session, agent stream) regardless of how the
   * caller consumes it. The caller chooses framing: SSE (`execute`) or WS (`executeWs`).
   *
   * Callbacks inside `createUIMessageStream` (execute/onFinish/onError) fire after the
   * caller starts draining the returned stream, so abort/lock release happens correctly
   * in both transports.
   */
  async function buildUiStream(taskId: string, userId: string, body: ReceivedMessageInput): Promise<ReadableStream> {
    // Distributed lock — prevent concurrent execution of the same task.
    // Heartbeat 续约 TTL,进程死亡时 lock 自然过期 → reconciler 检测到僵尸态。
    const lockAcquired = await acquireTaskLock(taskId);
    if (!lockAcquired) throw AppError.conflict("Task is already being processed");
    const stopLockHeartbeat = startLockHeartbeat(taskId);

    try {
      // 1. Verify ownership + persist inbound message + credit check
      const taskData = await taskRepo.getTaskForExecution(userId, taskId);
      if (!taskData) throw AppError.notFound("Task not found");
      await taskService.saveReceivedMessage(taskId, body, taskData.messageCount);
      await creditService.checkQuota(userId);

      // 2. Load task data (raw message stream; prefix is rebuilt by buildTurnInput)
      const { uiMessages, assistantMessageId, oldAssistantMessage } = await taskService.loadTaskData(taskId);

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
      // Compaction engine is task-bound too (captured at create, immutable) — the
      // read path and write path must agree on one engine, so it can't change
      // across a task's turns (a midlife rolling↔v3 switch orphans the task's
      // stored history — the two engines use separate stores).
      const compactionEngine = taskData.compactionEngine ?? undefined;
      // 思考模式是 per-message(不像 model / approval 需 task-bound):从本轮用户消息的
      // metadata.reasoning 读取。tool-result 回传或缺失 → undefined → buildRuntimeConfig 默认 "none"。
      const rawReasoning = "message" in body ? body.message.metadata?.reasoning : undefined;
      const reasoning: ReasoningEffort | undefined = isReasoningEffort(rawReasoning) ? rawReasoning : undefined;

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
          const mcpToolsPromise = agentRuntimeService.connectMcpTools(userId, taskId);

          // Resolve agent setup (parallel: tier, keys, config, subagents, sandbox)
          writer.write({
            type: `data-${DataPartEvent.AGENT_STATE}`,
            data: { text: AgentStateKey.AGENT_BUILDING, type: "general" },
            transient: true,
          });
          const { agentConfig, subagentDefs } = await buildAgentSetup(
            userId,
            sandbox,
            modelSlug,
            modelProvider,
            approvalMode,
            compactionEngine,
            reasoning,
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
          // Injected tool-build services — passed to runAgentLoop (construction-time), NOT on the runtime
          // context. waitAndResume closes over context.timezone, so build after the context exists.
          const toolServices = {
            memoryService,
            browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
            kanbanService,
            waitAndResume: waitAndResumeFactory
              ? (input: { delaySeconds: number; prompt: string }) =>
                  waitAndResumeFactory!({ userId, taskId, timezone: context.timezone }, input)
              : undefined,
            subagentDefs,
          };
          session.resolvedModelId = agentConfig.model.id;
          applyContextWorkspace(context, sandbox);
          addBaselineReminder(context);

          // Page-triggered tasks: notify the extension's side panel that execution has started.
          // Drops silently if the user isn't connected, so this is safe to emit unconditionally.
          browserBridgePool.push(userId, { type: "task_started", taskId });

          scheduleTitle(taskId, uiMessages, context);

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
          // Compaction repos — built here (per-env PG impls). 经 runAgentLoop 的 params 注入(不挂 context);
          // view_turn 的 compactionRepo 走构造期注入。turn-end fold 用 session.compactionRepos(多一个 compactionJobRepo)。
          const compactionRepo = createTaskCompactionRepository(db);
          const toolCompactionRepo = createTaskToolCompactionRepository(db);
          // v3 durable snapshot store — cross-turn restore. No-op for v1/v2.
          const snapshotRepo = createTaskCompactionSnapshotRepository(db);
          // Compaction-budget snapshot writer (server-only admin telemetry); agent-loop saveIfChanged at turn start.
          const taskBudgetRepo = createTaskBudgetRepository(db);
          const compactionRepos = { compactionRepo, toolCompactionRepo, snapshotRepo, taskBudgetRepo };
          // Kept on the session so turn-end finalizeTurn can build its engine. compactionJobRepo is
          // engine-only (summarize job state machine).
          session.compactionRepos = {
            compactionRepo,
            compactionJobRepo: createTaskCompactionLogRepository(db),
            toolCompactionRepo,
            snapshotRepo,
          };

          // Engine-agnostic core only (repos supplied to createCompactionEngine above/at finalize).
          // Shared with agent-loop's in-loop compactionDeps via buildCompactionDeps — same
          // (config, context) → identical deps, so the turn-end fold and the in-loop step compactor
          // can't drift on engine kind / model / BYOK credential. See its doc for the invariant.
          session.compactionDeps = buildCompactionDeps(agentConfig, context);

          // Await the MCP connection kicked off before agent setup (runs concurrently).
          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.MCP_CONNECTING,
            type: "general",
          });
          const mcpTools = await mcpToolsPromise;

          attachToolDiscoveryPool(context, mcpTools, toolKeys, agentConfig.model.contextWindow);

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
          // write-todos.tool.ts). The only extraInstructions is the operator's
          // global default preference charter ("" if unset); tasks have no
          // per-conversation override surface yet.
          const prefsCharter = await preferenceService.buildCharter({ userId });
          const runResult = await runAgentLoop({
            context,
            config: { ...agentConfig, toolKeys },
            input: {
              // 完整历史交给压缩引擎(v2 引擎 buildTurnInput 内部切到最后 boundary 之后;
              // v1 buildTurnInput 自己切)。
              messages: injectedMessages,
              mcpTools,
              memory: memoryIndex || undefined,
              extraInstructions: prefsCharter || undefined,
            },
            control: { abortSignal: session.abortController.signal },
            compactionRepos,
            toolServices,
          });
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
            await finalizeExecution(taskId, userId, session, messages as AppMessage[], isAborted, oldAssistantMessage);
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
            // Walk the cause chain so undici's real reason (e.g. a SocketError
            // behind a bare "terminated") lands in the log instead of just the
            // top-level message.
            log.error("stream.error", { taskId, err: describeError(error) });
            session.error = formatErrorLine(error);
          }
          return session.error;
        },
      });
    } catch (error) {
      stopLockHeartbeat();
      await releaseTaskLock(taskId);
      throw error;
    }
  }

  // ── Public API ──

  return {
    /**
     * Execute a streaming AI response for a task over HTTP/SSE.
     * Wraps `buildUiStream` with `createUIMessageStreamResponse` + Redis resume buffering.
     */
    async execute(taskId: string, user: AuthUser, body: ReceivedMessageInput): Promise<Response> {
      const uiStream = await buildUiStream(taskId, user.id, body);
      return createUIMessageStreamResponse({
        stream: uiStream,
        consumeSseStream: async ({ stream: sseStream }) => {
          try {
            const streamContext = getResumableStreamContext();
            if (streamContext) {
              await streamContext.saveStream(taskId, () => sseStream);
              log.info("stream.buffered", { taskId });
            }
          } catch (error) {
            log.error("stream.buffer_failed", { taskId, error });
          }
        },
      });
    },

    /**
     * Execute a streaming AI response for a task over WebSocket.
     * Pipes each UIMessageChunk as a `task:stream:frame` WS message to the caller-provided sender.
     *
     * No Redis resume — WS clients reconnect and refetch messages on drop.
     */
    async executeWs(
      taskId: string,
      userId: string,
      body: ReceivedMessageInput,
      send: (msg: WsServerMessage) => void,
    ): Promise<void> {
      const uiStream = await buildUiStream(taskId, userId, body);
      const reader = uiStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          send({ type: "task:stream:frame", taskId, frame: value });
        }
        send({ type: "task:stream:end", taskId });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log.error("stream.ws_read_failed", { taskId, error: message });
        send({ type: "task:stream:error", taskId, code: "stream_error", message });
      } finally {
        reader.releaseLock();
      }
    },

    /**
     * Real Stop — marks the task inactive AND aborts the in-process agent.
     *
     * Ordered deliberately:
     * 1. `taskService.abort` runs ownership check + persists `isActive=false`.
     * Throws on unauthorized access, preventing an attacker from enumerating
     * taskIds to cancel other users' runs.
     * 2. `abortManager.abort(taskId)` fires the AbortSignal wired into the active
     * `agentLoop`, interrupting the LLM request at its next await point.
     *
     * Used by both HTTP `/abort` and WS `task:stream:abort` so Stop behaves identically
     * across transports.
     */
    async abort(userId: string, taskId: string): Promise<void> {
      await taskService.abort(userId, taskId);
      const signalDelivered = abortManager.abort(taskId);

      // 立即推 WS,即使 agent 仍在 winding down ——
      // (流式 onFinish 时 finalizeExecution 也会推一次 kind=aborted,等价 no-op:
      // 客户端只是多 invalidate 一次 list,因为 aborted 不弹 toast,无副作用。)
      wsHub.sendToUser(userId, {
        type: "task:event",
        taskId,
        kind: "aborted",
        finishReason: "abort",
      });

      log.info("task.abort_requested", { taskId, userId, signalDelivered });
    },

    // ── Stream recovery ──

    async resumeStream(taskId: string): Promise<ReadableStream<string> | null | undefined> {
      const streamContext = getResumableStreamContext();
      if (!streamContext) return undefined;

      log.info("stream.resuming", { taskId });
      const result = await streamContext.resumeStream(taskId);
      log.info("stream.resume_result", { taskId, hasStream: !!result });
      return result;
    },

    async getStreamStatus(taskId: string): Promise<ResumableStreamStatus> {
      const streamContext = getResumableStreamContext();
      if (!streamContext) return "not_found";
      return streamContext.getStreamStatus(taskId);
    },

    /**
     * Late-bind the wait_and_resume factory. Called once at boot from index.ts,
     * after the schedule subsystem is wired. Without this, the `wait_and_resume`
     * tool is omitted (createTools returns {} when context.toolDeps.waitAndResume is null).
     */
    setWaitAndResumeFactory(factory: WaitAndResumeFactory): void {
      waitAndResumeFactory = factory;
      log.info("wait_and_resume.factory_bound", {});
    },
  };
}

export type TaskOrchestrator = ReturnType<typeof createTaskOrchestrator>;
