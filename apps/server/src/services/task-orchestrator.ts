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
  buildAgentStream,
  createAgentConfigService,
  createAgentService,
  createCreditService,
  createMcpService,
  createModel,
  createModelService,
  createTaskService,
  createTitleService,
  NodeSandbox,
  zapvolContextSchema,
  type CompactionDeps,
  type StepUsageData,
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
import type { AuthUser } from "@/lib/types";
import type { Database } from "@/db";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createTaskRepository } from "@/repositories/task-repository";

const log = createLogger("task-execution");

export function createTaskOrchestrator(db: Database) {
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
  const agentConfigService = createAgentConfigService(modelService, createServerMcpToolProvider(mcpService), log);

  return {
    /**
     * Execute a streaming AI response for a task.
     *
     * Uses createUIMessageStream({ execute, onFinish }) pattern from myna:
     * - execute: sandbox init, MCP, title, build agent stream → writer.merge()
     * - onFinish: receives finalized messages with ALL parts → persist to DB
     */
    async execute(taskId: string, user: AuthUser, body: Record<string, unknown>): Promise<Response> {
      // Distributed lock — prevent concurrent execution of the same task
      const lockAcquired = await acquireTaskLock(taskId);
      if (!lockAcquired) throw AppError.conflict("Task is already being processed");

      try {
        // 1. Verify ownership
        const taskData = await taskRepo.getTaskForExecution(user.id, taskId);
        if (!taskData) throw AppError.notFound("Task not found");

        // 2. Persist inbound message (delegate to shared service)
        await taskService.persistInboundMessage(taskId, body, taskData.messageCount);

        // Pre-stream credit check
        await creditService.checkQuota(user.id);

        // 3. Load task data (delegate to shared service)
        const taskMeta = taskData.metadata as TaskMetadata | undefined;
        const { uiMessages, compactionMap, assistantMessageId, oldAssistantMessage } =
          await taskService.loadTaskData(taskId);
        const lastContextTokens = taskMeta?.contextUsage?.totalTokens;

        log.info("stream.starting", { taskId, msgCount: uiMessages.length, compactionEntries: compactionMap.size });

        // Shared mutable refs — written inside execute, read in onFinish
        const sandbox = new NodeSandbox(taskId);
        const abortController = abortManager.create(taskId);
        let stepUsagesRef: StepUsageData[] = [];
        let compactionDeps: CompactionDeps | undefined;
        let contextRef: Awaited<ReturnType<typeof zapvolContextSchema.parse>> | undefined;
        let errorRef: string | undefined;

        // Extract explicit model slug from last user message (needed for resolveAgentConfig)
        const lastUserMsg = uiMessages.filter((m) => m.role === "user").pop();
        const explicitModelSlug = (lastUserMsg?.metadata as UserMetadata | undefined)?.modelId;

        // 4. createUIMessageStream
        const uiStream = createUIMessageStream<ZapvolMessage>({
          originalMessages: uiMessages as ZapvolMessage[],
          generateId: () => assistantMessageId,
          execute: async ({ writer }) => {
            // Context — sandbox instance exists (sync constructor), ensureReady called below
            const context = zapvolContextSchema.parse({
              taskId,
              userId: user.id,
              sandbox,
              writer,
            });
            contextRef = context;
            context.write(DataPartEvent.AGENT_INIT, {});
            context.addReminder("Never use emojis or special symbols in the output.");

            // Title generation (fire-and-forget)
            if (uiMessages.length <= 1) {
              const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
              void titleService.generateTitle(taskId, firstText).then((title) => {
                if (title) context.writeTransient(DataPartEvent.TITLE_UPDATED, { taskId, title });
              });
            }

            // Parallel: resolve configs + sandbox ready
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.BUILDING_AGENT,
              type: "general",
            });
            const userTier = await creditService.getUserTier(user.id);

            const [agentConfig, subagentDefs] = await Promise.all([
              agentConfigService.resolveAgentConfig(user.id, userTier, explicitModelSlug),
              agentService
                .listDetails()
                .then((agents) => agentConfigService.resolveSubagentDefs(user.id, userTier, agents)),
              sandbox.ensureReady(),
            ]);

            context.workspace = process.env.SANDBOX_WORKDIR?.trim() || sandbox.workspace;
            context.subagentDefs = subagentDefs;

            // Build compaction deps (shared by buildAgentStream + onFinish)
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.BUILDING_CONTEXT,
              type: "general",
            });
            compactionDeps = {
              taskId,
              storage: {
                async read(path: string) {
                  try {
                    return (await sandbox.readFile({ path })).content;
                  } catch {
                    return null;
                  }
                },
                async write(path: string, content: string) {
                  await sandbox.writeFile({ path, content, createDirs: true });
                },
              },
              createModel: (modelId: string) => createModel(modelId),
              contextWindow: agentConfig.contextWindow,
              compactionModelId: agentConfig.compactionModelId,
              logger: log,
            };

            // Connect MCP servers
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.CONNECTING_MCP,
              type: "general",
            });
            const mcpTools = await agentConfigService.connectMcpTools(user.id, taskId);

            // Build agent stream and merge into writer
            const { stream: agentStream, stepUsages } = await buildAgentStream({
              // Core
              context,
              // Model config
              modelId: agentConfig.modelId,
              maxSteps: agentConfig.maxSteps,
              toolKeys: agentConfig.toolKeys,
              stopConditions: agentConfig.stopConditions,
              mcpTools,
              // Messages
              messages: uiMessages as ZapvolMessage[],
              assistantMessageId,
              // Compaction
              compactionMap,
              compactionDeps,
              lastContextTokens,
              // Execution
              abortSignal: abortController.signal,
            });
            stepUsagesRef = stepUsages;
            writer.merge(agentStream!);
          },

          // 6. onFinish — 接收包含所有 parts（text + tool + reasoning）的最终消息，统一持久化
          onFinish: async ({ messages, isAborted }) => {
            try {
              // 6a. 取最后一条 assistant 消息
              const lastMessage = messages?.[messages.length - 1];
              if (!lastMessage || lastMessage.role !== "assistant") {
                log.warn("assistant.no_message_on_finish", { taskId });
                return;
              }

              const assistantMessage = lastMessage as ZapvolMessage;

              // 6b. 如果 stream 出错（onError 先于 onFinish 执行），将错误信息合并到 metadata
              if (errorRef) {
                const meta = (assistantMessage.metadata ?? {}) as Record<string, unknown>;
                meta.finishReason = "error";
                meta.error = errorRef;
                meta.completedAt = Date.now();
                assistantMessage.metadata = meta as ZapvolMessage["metadata"];
              }

              // 6c. 持久化 assistant 消息（含 metadata、usage 累加、abort 标记）
              const contextUsage = stepUsagesRef[stepUsagesRef.length - 1]?.usage;
              const { roundUsage } = await taskService.saveAssistantMessage(
                taskId,
                assistantMessage,
                abortController.signal.aborted || isAborted,
                oldAssistantMessage,
                contextUsage,
              );

              // 6d. 触发压缩摘要（fire-and-forget）
              if (compactionDeps) {
                void taskService.generateCompactionSummary(
                  taskId,
                  messages as ZapvolMessage[],
                  assistantMessage,
                  compactionDeps,
                );
              }

              // 6e. 保存执行记录（token 用量 + 子 agent 执行）
              const subagentExecs = contextRef?.subagentExecutions ?? [];
              await taskService.saveExecutionRecords(
                taskId,
                user.id,
                assistantMessage.id,
                stepUsagesRef,
                subagentExecs,
              );

              // 6f. 扣减积分（主 agent + 子 agent token 总量）
              const subagentTokens = subagentExecs.reduce((sum, e) => sum + (e.usage.totalTokens ?? 0), 0);
              const totalTokens = (roundUsage?.totalTokens ?? 0) + subagentTokens;
              if (totalTokens > 0) {
                void creditService.consume(user.id, taskId, totalTokens).catch((err) => {
                  log.error("credit.consume_failed", { taskId, error: err });
                });
              }

              log.info("assistant.persisted", {
                taskId,
                messageId: assistantMessage.id,
                steps: stepUsagesRef.length,
                tokens: roundUsage?.totalTokens,
              });
            } catch (error) {
              log.error("assistant.persist_failed", { taskId, error });
            } finally {
              abortManager.remove(taskId);
              void mcpClientManager.disconnectTask(taskId);
              void releaseTaskLock(taskId);
            }
          },

          onError: (error) => {
            const message =
              error instanceof Error ? error.message : JSON.stringify(error) || "An unexpected error occurred";
            // AI SDK 可能多次调用 onError（merge catch + execute catch），只记录一次
            if (!errorRef) {
              log.error("stream.error", { taskId, error: message });
              errorRef = message;
            }
            return errorRef;
          },
        });

        // 7. Return streaming response with stream buffering for resume
        return createUIMessageStreamResponse({
          stream: uiStream,
          consumeSseStream: async ({ stream: sseStream }) => {
            try {
              const streamContext = this._getResumableStreamContext();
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

    // ============================================================================
    // Stream recovery
    // ============================================================================

    async resumeStream(taskId: string): Promise<ReadableStream<string> | null | undefined> {
      const streamContext = this._getResumableStreamContext();
      if (!streamContext) return undefined;

      log.info("stream.resuming", { taskId });
      const result = await streamContext.resumeStream(taskId);
      log.info("stream.resume_result", { taskId, hasStream: !!result });
      return result;
    },

    async getStreamStatus(taskId: string): Promise<ResumableStreamStatus> {
      const streamContext = this._getResumableStreamContext();
      if (!streamContext) return "not_found";

      return streamContext.getStreamStatus(taskId);
    },

    _getResumableStreamContext(): ResumableStreamContext | null {
      const redis = getRedisClients();
      if (!redis) return null;

      return createResumableStreamContext({
        redis: { publisher: redis.publisher, subscriber: redis.subscriber },
      });
    },
  };
}

export type TaskOrchestrator = ReturnType<typeof createTaskOrchestrator>;
