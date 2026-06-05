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
  TOOL_NAME_TEAM,
  type ReceivedMessageInput,
  type UserMetadata,
  type WsServerMessage,
  type ZapvolMessage,
  type ZapvolUIMessage,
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
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createCompactionDeps,
  createCreditService,
  createKanbanService,
  createMcpService,
  createMemoryService,
  createModel,
  createModelService,
  createPlaintextKeyEncryption,
  createTaskService,
  createTitleService,
  describeContextLength,
  extractMemories,
  getMemoryWorkspace,
  injectUserSkills,
  isContextLengthError,
  NodeSandbox,
  runAgentLoop,
  runCompactionExtraction,
  toUIMessageStream,
  zapvolContextSchema,
  type CompactionCheckpoint,
  type CompactionDeps,
  type JobQueue,
  type StepUsageData,
  type StreamWriter,
  type ZapvolContext,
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
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createTaskCompactionLogRepository } from "@/repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "@/repositories/task-compaction-repository";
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
 * `session`, and everything else. That pins the heavy ZapvolContext + message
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
  context?: ZapvolContext;
  resolvedModelId?: string;
  error?: string;
  /**
   * Holds runResult.captureCheckpoint — called once at the start of finalizeExecution, then cleared.
   * Takes optional `assistantParts` so the closure can promote any remaining `pendingByCallId` →
   * `appliedByCallId` (offloading raw via ToolDataStore) on natural completion. HITL pause path
   * skips promote internally based on parts containing `state: "input-available"` tool calls.
   */
  captureCheckpoint?: (opts?: { assistantParts?: readonly unknown[] }) => Promise<CompactionCheckpoint>;
}

/**
 * Per-request factory used to build context.toolDeps.waitAndResume.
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
  const taskService = createTaskService(taskRepo, log);
  const titleService = createTitleService(taskRepo, log);
  const creditService = createCreditService(createCreditRepository(db), log);
  const agentService = createAgentService(createAgentRepository(db), log);
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const kanbanService = createKanbanService(createKanbanRepository(db), log);
  const modelService = createModelService(createModelRepository(db), apiKeyService, log);
  const mcpService = createMcpService(
    createMcpRepository(db),
    createServerOAuthTokenRefresher(),
    injectCredentials,
    log,
  );
  const resourceRepo = createResourceRepository(db);
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
    log,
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
  function scheduleTitle(taskId: string, uiMessages: ZapvolMessage[], context: ZapvolContext): void {
    if (uiMessages.length > 1) return;
    const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
    // Delegate to module-level emitter so the Promise callback can't capture
    // `uiMessages` / `firstText` / the surrounding context via closure scope.
    if (context.writer) emitTitleWhenReady(titleService.generateTitle(taskId, firstText), taskId, context.writer);
  }

  /** Parallel resolution: user tier, agent config (with provider key), subagent defs, sandbox readiness. */
  async function buildAgentSetup(userId: string, sandbox: NodeSandbox, modelSlug?: string, modelProvider?: string) {
    const userTier = await creditService.getUserTier(userId);

    const [agentConfig, subagentDefs] = await Promise.all([
      agentConfigService.buildAgentConfig(userId, userTier, modelSlug, modelProvider),
      agentConfigService.buildSubagentDefs(userId, userTier),
      sandbox.ensureReady(),
    ]);

    return { agentConfig, subagentDefs };
  }

  /** Finalize a completed stream: persist message, save records, consume credits, schedule background work. */
  async function finalizeExecution(
    taskId: string,
    userId: string,
    session: ExecutionSession,
    messages: ZapvolMessage[],
    isAborted: boolean,
    oldAssistantMessage?: ZapvolMessage,
  ): Promise<void> {
    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== "assistant") {
      log.warn("assistant.no_message_on_finish", { taskId });
      return;
    }

    const aiMessage = lastMessage as Extract<ZapvolMessage, { role: "assistant" }>;

    // Snapshot end-state immediately — releases the AgentLoopResult / StreamTextResult /
    // stepCompactor reference chain. After this call, only the plain local `endState`
    // is kept; the heavy stream objects can be GC'd.
    //
    // 传入 assistantParts 让 captureCheckpoint 在非 HITL pause 路径统一 promote 剩余
    // pending → applied(turn 末 raw 落沙箱供 prevTurn 跨轮使用)。
    let endState: CompactionCheckpoint | undefined;
    if (session.captureCheckpoint) {
      endState = await session.captureCheckpoint({ assistantParts: aiMessage.parts });
      session.captureCheckpoint = undefined;
    }

    // Destructure into locals so background-job closures don't transitively capture the
    // entire ExecutionSession. Matters in inline JobQueue mode (desktop/dev) where the
    // execute closure lives until the job resolves.
    const { error, resolvedModelId, streamStartedAt, stepUsages, abortController, compactionDeps, context } = session;
    const memorySandbox = context?.toolDeps.memorySandbox;
    const subagentExecs = context?.subagentExecutions ?? [];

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

    // Persist message, accumulate usage, update task metadata
    const contextUsage = stepUsages[stepUsages.length - 1]?.usage;
    const { roundUsage, lifecycle } = await taskService.finalizeTurn(
      taskId,
      aiMessage,
      abortController.signal.aborted || isAborted,
      oldAssistantMessage,
      contextUsage,
      endState?.inFlightTurn,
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

    // compaction extraction (background) — turn-end LLM extracts decision
    // entries into `task_compaction`.
    if (compactionDeps) {
      // BullMQ path: `payload` is serialized; the BullMQ worker process
      // picks it up and runs processCompactionExtract.
      // Inline path: `payload` ignored; the closure invokes the shared
      // worker logic directly with the live compactionDeps.
      // Same shape as desktop's enqueue site — both call runCompactionExtraction
      // with deps that already have the decision-log repos wired.
      jobQueue.enqueue(
        "compaction.extract",
        {
          taskId,
          assistantId: aiMessage.id,
          modelId: resolvedModelId ?? "unknown",
          contextWindow: compactionDeps.contextWindow,
          compactionModelId: compactionDeps.compactionModelId,
          ...(compactionDeps.compactionFallbackModelId
            ? { compactionFallbackModelId: compactionDeps.compactionFallbackModelId }
            : {}),
        },
        () =>
          runCompactionExtraction({
            taskId,
            assistantId: aiMessage.id,
            deps: compactionDeps,
          }),
        { jobId: `compaction:${taskId}:${aiMessage.id}` },
      );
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

    // Index search resources (background)
    jobQueue.enqueue(
      "resource.index",
      { taskId, userId },
      () => indexSearchResources(messages, userId, taskId, resourceRepo, log),
      { jobId: `resource:${taskId}:${aiMessage.id}` },
    );

    // Memory extraction (background)
    if (memorySandbox && compactionDeps) {
      const { createModel: compactionCreateModel, compactionModelId } = compactionDeps;
      jobQueue.enqueue(
        "memory.extract",
        {
          taskId,
          userId,
          assistantMessageId: aiMessage.id,
          compactionModelId,
        },
        () =>
          extractMemories({
            messages,
            memorySandbox,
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

      // 2. Load task data (pass already-loaded metadata to avoid redundant DB query)
      const { uiMessages, assistantMessageId, oldAssistantMessage, checkpoint } = await taskService.loadTaskData(
        taskId,
        taskData.metadata,
      );

      log.info("stream.starting", { taskId, msgCount: uiMessages.length });

      // 3. Execution session — shared mutable state across callbacks.
      const sandbox = new NodeSandbox(taskId);
      const session: ExecutionSession = {
        abortController: abortManager.create(taskId),
        streamStartedAt: Date.now(),
        stepUsages: [],
      };

      const lastUserMsg = uiMessages.filter((m) => m.role === "user").pop();
      const userMeta = lastUserMsg?.metadata as UserMetadata | undefined;
      const modelSlug = userMeta?.modelId;
      const modelProvider = userMeta?.modelProvider;

      // 4. Stream —— meta role(压缩标记)不进 AI SDK 的 originalMessages
      return createUIMessageStream<ZapvolUIMessage>({
        originalMessages: asUIMessages(uiMessages),
        generateId: () => assistantMessageId,
        execute: async ({ writer }) => {
          const context = zapvolContextSchema.parse({
            taskId,
            userId: userId,
            sandbox,
            writer,
            toolDeps: {
              browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
              kanbanService,
              waitAndResume: waitAndResumeFactory
                ? (input: { delaySeconds: number; prompt: string }) =>
                    waitAndResumeFactory!({ userId, taskId, timezone: context.timezone }, input)
                : undefined,
            },
          });
          session.context = context;
          // Transient: no client consumer reads this; it only signals "stream started".
          // Persisting it as a part used to materialize an empty assistant bubble before
          // any visible content arrived, which pushed the outer thinking indicator down
          // a row mid-state-transition. Final message persistence still works because
          // onFinish saves the full parts array (text / tool / step-start) regardless.
          context.writeTransient(DataPartEvent.AGENT_INIT, {});
          addBaselineReminder(context);

          // Page-triggered tasks: notify the extension's side panel that execution has started.
          // Drops silently if the user isn't connected, so this is safe to emit unconditionally.
          browserBridgePool.push(userId, { type: "task_started", taskId });

          scheduleTitle(taskId, uiMessages, context);

          // Resolve agent setup (parallel: tier, keys, config, subagents, sandbox)
          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.AGENT_BUILDING,
            type: "general",
          });
          const { agentConfig, subagentDefs } = await buildAgentSetup(userId, sandbox, modelSlug, modelProvider);

          session.resolvedModelId = agentConfig.modelId;
          applyContextWorkspace(context, sandbox);
          context.toolDeps.subagentDefs = subagentDefs;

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
          session.compactionDeps = createCompactionDeps({
            taskId,
            sandbox,
            createModel: (modelId: string) => createModel(modelId, agentConfig.providerKey),
            contextWindow: agentConfig.contextWindow,
            compactionModelId: agentConfig.compactionModelId,
            logger: log,
            // decision-log repos .
            compactionRepo: createTaskCompactionRepository(db),
            extractionJobRepo: createTaskCompactionLogRepository(db),
            compactionAuditRepo: createTaskToolCompactionRepository(db),
          });

          // view_turn tool reads from compactionRepo via toolDeps (default).
          context.toolDeps.compactionRepo = session.compactionDeps.compactionRepo;

          // Memory sandbox (persistent, cross-session)
          const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
          await memorySandbox.ensureReady();
          const memoryIndex = await createMemoryService({ sandbox: memorySandbox, log }).loadIndex();
          context.toolDeps.memorySandbox = memorySandbox;

          // Connect MCP servers
          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.MCP_CONNECTING,
            type: "general",
          });
          const mcpTools = await agentConfigService.connectMcpTools(userId, taskId);

          attachToolDiscoveryPool(context, mcpTools, toolKeys, agentConfig.contextWindow);

          // User-explicit skill activation (`/skill-name` protocol) —— validate names,
          // produce directive reminder; model loads each via view_skill progressively.
          // Failures surface as a reminder block, do not abort the round.
          const skillResult = await injectUserSkills({
            messages: uiMessages as ZapvolMessage[],
            context,
            log,
          });

          // Run one agent round. Cross-tool routing / quality rules live in
          // each tool's own INSTRUCTIONS block (see task.tool.ts,
          // write-todos.tool.ts); no extraInstructions needed here.
          const runResult = await runAgentLoop({
            context,
            config: { ...agentConfig, toolKeys },
            messages: skillResult.messages,
            mcpTools,
            memory: memoryIndex || undefined,
            checkpoint,
            logger: log,
            abortSignal: session.abortController.signal,
          });
          session.stepUsages = runResult.stepUsages;
          // Store ONLY the snapshot accessor — not the full runResult. Once
          // finalizeExecution calls captureCheckpoint() and clears it,
          // the StreamTextResult and stepCompactor become unreachable and can be GC'd.
          session.captureCheckpoint = runResult.captureCheckpoint;

          // agent.stream() 已发起,等 LLM 首字节。
          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.AGENT_RUNNING,
            type: "progress",
          });

          writer.merge(
            toUIMessageStream(runResult.agentStream, {
              context,
              modelId: agentConfig.modelId,
              assistantMessageId,
              createdAt: session.streamStartedAt,
              messages: uiMessages as ZapvolMessage[],
            }),
          );
        },

        onFinish: async ({ messages, isAborted }) => {
          try {
            await finalizeExecution(
              taskId,
              userId,
              session,
              messages as ZapvolMessage[],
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
          const message =
            error instanceof Error ? error.message : JSON.stringify(error) || "An unexpected error occurred";
          if (!session.error) {
            log.error("stream.error", { taskId, error: message });
            session.error = message;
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
     * `runAgentLoop`, interrupting the LLM request at its next await point.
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
