/**
 * Task execution service — server-specific SSE streaming orchestration.
 *
 * Delegates persistence to @zapvol/backend shared TaskOrchestrator.
 * Handles: distributed lock, Redis stream resume, MCP client lifecycle, abort management.
 */

import { createUIMessageStream, createUIMessageStreamResponse } from "ai";

import {
  AgentStateKey,
  DataPartEvent,
  extractContentForTitle,
  type TaskMetadata,
  type UserMetadata,
  type ZapvolMessage,
} from "@zapvol/common";
import {
  AppError,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createCompactionDeps,
  createCreditService,
  createMcpService,
  createMemoryService,
  createModel,
  createModelService,
  createPlaintextKeyEncryption,
  createTaskService,
  createTitleService,
  extractMemories,
  getMemoryWorkspace,
  NodeSandbox,
  runAgentStream,
  toUIMessageStream,
  zapvolContextSchema,
  type CompactionDeps,
  type StepUsageData,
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
import { acquireTaskLock, releaseTaskLock } from "@/lib/task-lock";
import type { AuthUser, DeferTask } from "@/lib/types";
import type { Database } from "@/db";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createResourceRepository } from "@/repositories/resource-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { indexSearchResources } from "@/services/resource-extractor";

const log = createLogger("task-execution");

const noopDeferTask: DeferTask = () => {};

/** Mutable state shared across execute/onFinish/onError callbacks within a single stream. */
interface ExecutionSession {
  sandbox: NodeSandbox;
  abortController: AbortController;
  streamStartedAt: number;
  stepUsages: StepUsageData[];
  compactionDeps?: CompactionDeps;
  context?: ZapvolContext;
  resolvedModelId?: string;
  error?: string;
  /** 读取本轮末尾的 round 压缩边界（plan + runtime），finalizeRound 持久化用 */
  getCompactedRoundCount?: () => number;
  /** 读取本轮截断过的 toolCallId 列表（tool 层 index） */
  getCompactedToolIds?: () => string[];
  /** 读取本轮应用过 stage 摘要的 anchorToolCallId 列表（stage 层 index） */
  getCompactedStageIds?: () => string[];
}

export function createTaskOrchestrator(db: Database, defer: DeferTask = noopDeferTask) {
  const taskRepo = createTaskRepository(db);
  const taskService = createTaskService(taskRepo, log);
  const titleService = createTitleService(taskRepo, log);
  const creditService = createCreditService(createCreditRepository(db), log);
  const agentService = createAgentService(createAgentRepository(db), log);
  const modelService = createModelService(createModelRepository(db), log);
  const mcpService = createMcpService(
    createMcpRepository(db),
    createServerOAuthTokenRefresher(),
    injectCredentials,
    log,
  );
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const resourceRepo = createResourceRepository(db);
  const agentConfigService = createAgentConfigService(modelService, createServerMcpToolProvider(mcpService), log);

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
    void titleService.generateTitle(taskId, firstText).then((title) => {
      if (title) context.writeTransient(DataPartEvent.TITLE_UPDATED, { taskId, title });
    });
  }

  /** Parallel resolution: user tier, provider keys, agent config, subagent defs, sandbox readiness. */
  async function resolveAgentSetup(userId: string, sandbox: NodeSandbox, explicitModelSlug?: string) {
    const userTier = await creditService.getUserTier(userId);
    const providerKeys = await apiKeyService.loadProviderKeys(userId);
    const hasUserKeys = Object.keys(providerKeys).length > 0;

    const [agentConfig, subagentDefs] = await Promise.all([
      agentConfigService.resolveAgentConfig(userId, userTier, explicitModelSlug),
      agentService.listDetails().then((agents) => agentConfigService.resolveSubagentDefs(userId, userTier, agents)),
      sandbox.ensureReady(),
    ]);

    return { agentConfig, subagentDefs, providerKeys, hasUserKeys };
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

    // Merge error info into metadata if stream errored
    if (session.error) {
      aiMessage.metadata ??= {
        modelId: session.resolvedModelId ?? "unknown",
        createdAt: session.streamStartedAt,
      };
      aiMessage.metadata.finishReason = "error";
      aiMessage.metadata.error = session.error;
      aiMessage.metadata.completedAt = Date.now();
    }

    // Persist message, accumulate usage, update task metadata
    const contextUsage = session.stepUsages[session.stepUsages.length - 1]?.usage;
    const compactedRoundCount = session.getCompactedRoundCount?.();
    const compactedToolIds = session.getCompactedToolIds?.();
    const compactedStageIds = session.getCompactedStageIds?.();
    const { roundUsage } = await taskService.finalizeRound(
      taskId,
      aiMessage,
      session.abortController.signal.aborted || isAborted,
      oldAssistantMessage,
      contextUsage,
      compactedRoundCount,
      compactedToolIds,
      compactedStageIds,
    );

    // Compaction summary (background)
    if (session.compactionDeps) {
      defer(taskService.generateCompactionSummary(taskId, messages, aiMessage, session.compactionDeps));
    }

    // Save execution records (token usage + subagent executions)
    const subagentExecs = session.context?.subagentExecutions ?? [];
    await taskService.saveExecutionRecords(taskId, userId, aiMessage.id, session.stepUsages, subagentExecs);

    // Credit consumption (background)
    const subagentTokens = subagentExecs.reduce((sum, e) => sum + (e.usage.totalTokens ?? 0), 0);
    const totalTokens = (roundUsage?.totalTokens ?? 0) + subagentTokens;
    if (totalTokens > 0) {
      defer(
        creditService.consume(userId, taskId, totalTokens).catch((err) => {
          log.error("credit.consume_failed", { taskId, error: err });
        }),
      );
    }

    // Index search resources (background)
    defer(indexSearchResources(messages, userId, taskId, resourceRepo, log));

    // Memory extraction (background)
    if (session.context?.memorySandbox && session.compactionDeps) {
      defer(
        extractMemories({
          messages: messages as ZapvolMessage[],
          memorySandbox: session.context.memorySandbox,
          createModel: session.compactionDeps.createModel,
          compactionModelId: session.compactionDeps.compactionModelId,
          log,
        }),
      );
    }

    log.info("assistant.persisted", {
      taskId,
      messageId: aiMessage.id,
      steps: session.stepUsages.length,
      tokens: roundUsage?.totalTokens,
    });
  }

  // ── Public API ──

  return {
    /**
     * Execute a streaming AI response for a task.
     *
     * Uses createUIMessageStream({ execute, onFinish }) pattern:
     * - execute: sandbox init, MCP, title, build agent stream → writer.merge()
     * - onFinish: receives finalized messages with ALL parts → persist to DB
     */
    async execute(taskId: string, user: AuthUser, body: Record<string, unknown>): Promise<Response> {
      // Distributed lock — prevent concurrent execution of the same task
      const lockAcquired = await acquireTaskLock(taskId);
      if (!lockAcquired) throw AppError.conflict("Task is already being processed");

      try {
        // 1. Verify ownership + persist inbound message + credit check
        const taskData = await taskRepo.getTaskForExecution(user.id, taskId);
        if (!taskData) throw AppError.notFound("Task not found");
        await taskService.persistInboundMessage(taskId, body, taskData.messageCount);
        await creditService.checkQuota(user.id);

        // 2. Load task data
        const taskMeta = taskData.metadata as TaskMetadata | undefined;
        const { uiMessages, compactionMap, assistantMessageId, oldAssistantMessage } =
          await taskService.loadTaskData(taskId);
        const lastContextTokens = taskMeta?.contextTokens;
        // 与 lastContextTokens 配对的三层压缩 index：三层在 prepareInitialMessages
        // 一次遍历内前置还原（round 层由 resolveRoundStatus，tool/stage 层在 buildResult
        // per-round 调用 restoreRoundCompactions）
        const priorCompactedCount = taskMeta?.compactedRoundCount;
        const priorCompactedToolIds = taskMeta?.compactedToolIds;
        const priorCompactedStageIds = taskMeta?.compactedStageIds;

        log.info("stream.starting", { taskId, msgCount: uiMessages.length, compactionEntries: compactionMap.size });

        // 3. Execution session — shared mutable state across callbacks
        const session: ExecutionSession = {
          sandbox: new NodeSandbox(taskId),
          abortController: abortManager.create(taskId),
          streamStartedAt: Date.now(),
          stepUsages: [],
        };

        const lastUserMsg = uiMessages.filter((m) => m.role === "user").pop();
        const explicitModelSlug = (lastUserMsg?.metadata as UserMetadata | undefined)?.modelId;

        // 4. Stream
        const uiStream = createUIMessageStream<ZapvolMessage>({
          originalMessages: uiMessages as ZapvolMessage[],
          generateId: () => assistantMessageId,

          execute: async ({ writer }) => {
            const context = zapvolContextSchema.parse({
              taskId,
              userId: user.id,
              sandbox: session.sandbox,
              writer,
            });
            session.context = context;
            context.write(DataPartEvent.AGENT_INIT, {});
            context.addReminder("Never use emojis or special symbols in the output.");

            scheduleTitle(taskId, uiMessages as ZapvolMessage[], context);

            // Resolve agent setup (parallel: tier, keys, config, subagents, sandbox)
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.BUILDING_AGENT,
              type: "general",
            });
            const { agentConfig, subagentDefs, providerKeys, hasUserKeys } = await resolveAgentSetup(
              user.id,
              session.sandbox,
              explicitModelSlug,
            );

            session.resolvedModelId = agentConfig.modelId;
            context.workspace = process.env.SANDBOX_WORKDIR?.trim() || session.sandbox.workspace;
            context.subagentDefs = subagentDefs;

            // Build compaction deps
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.BUILDING_CONTEXT,
              type: "general",
            });
            session.compactionDeps = createCompactionDeps({
              taskId,
              sandbox: session.sandbox,
              createModel: (modelId: string) => createModel(modelId, hasUserKeys ? providerKeys : undefined),
              contextWindow: agentConfig.contextWindow,
              compactionModelId: agentConfig.compactionModelId,
              logger: log,
            });

            // Memory sandbox (persistent, cross-session)
            const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(user.id));
            await memorySandbox.ensureReady();
            const memoryIndex = await createMemoryService({ sandbox: memorySandbox, log }).loadIndex();
            context.memorySandbox = memorySandbox;

            // Connect MCP servers
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.CONNECTING_MCP,
              type: "general",
            });
            const mcpTools = await agentConfigService.connectMcpTools(user.id, taskId);

            // Run agent stream
            const { agentResult, stepUsages, getCompactedRoundCount, getCompactedToolIds, getCompactedStageIds } =
              await runAgentStream({
                context,
                modelId: agentConfig.modelId,
                maxSteps: agentConfig.maxSteps,
                toolKeys: agentConfig.toolKeys,
                stopConditions: agentConfig.stopConditions,
                providerKeys: hasUserKeys ? providerKeys : undefined,
                mcpTools,
                memory: memoryIndex || undefined,
                messages: uiMessages as ZapvolMessage[],
                assistantMessageId,
                compactionMap,
                compactionDeps: session.compactionDeps,
                lastContextTokens,
                priorCompactedCount,
                priorCompactedToolIds,
                priorCompactedStageIds,
                abortSignal: session.abortController.signal,
              });
            session.stepUsages = stepUsages;
            session.getCompactedRoundCount = getCompactedRoundCount;
            session.getCompactedToolIds = getCompactedToolIds;
            session.getCompactedStageIds = getCompactedStageIds;

            writer.merge(
              toUIMessageStream(agentResult, {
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
                user.id,
                session,
                messages as ZapvolMessage[],
                isAborted,
                oldAssistantMessage,
              );
            } catch (error) {
              log.error("assistant.persist_failed", { taskId, error });
            } finally {
              abortManager.remove(taskId);
              defer(mcpClientManager.disconnectTask(taskId));
              await releaseTaskLock(taskId);
            }
          },

          onError: (error) => {
            const message =
              error instanceof Error ? error.message : JSON.stringify(error) || "An unexpected error occurred";
            if (!session.error) {
              log.error("stream.error", { taskId, error: message });
              session.error = message;
            }
            return session.error;
          },
        });

        // 5. Return streaming response with resume buffering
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
      } catch (error) {
        await releaseTaskLock(taskId);
        throw error;
      }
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
  };
}

export type TaskOrchestrator = ReturnType<typeof createTaskOrchestrator>;
