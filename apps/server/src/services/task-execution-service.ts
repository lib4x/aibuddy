/**
 * Task execution service — handles AI streaming for tasks.
 *
 * Aligned with myna's taskExecutionService.execute():
 * 1. Acquire distributed lock
 * 2. Persist inbound message (user messages + tool invocations)
 * 3. Load task data (messages, assistantMessageId logic)
 * 4. createUIMessageStream with execute + onFinish lifecycle
 * 5. Inside execute: sandbox init, MCP, title gen, agent stream → writer.merge()
 * 6. onFinish: persist assistant message (full parts), token usage, credits, cleanup
 * 7. Tool output reducers + streaming response
 */

import type { LanguageModelUsage } from "ai";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { and, eq } from "drizzle-orm";

import type { AssistantMetadata, TaskMetadata, UserMetadata, ZapvolMessage } from "@zapvol/common";
import { AgentStateKey, DataPartEvent } from "@zapvol/common";
import {
  buildAgentStream,
  createModel,
  generateRoundSummary,
  zapvolContextSchema,
  type CompactionDeps,
  type MessageCompaction,
  type StepUsageData,
} from "@zapvol/agent-core";
import { NodeSandbox } from "@zapvol/sandbox";

import { abortManager } from "@/lib/abort-manager";
import { AppError } from "@/lib/app-error";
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
import { message, task, taskTokenUsage } from "@/db/schema";
import { toMessage } from "@/mappers/task-mapper";
import { createCreditService } from "@/services/credit-service";
import { createTitleService } from "@/services/title-service";
import { createToolService } from "@/services/tool-service";

const log = createLogger("task-execution");

/** 累加两段 usage（HITL 场景：同一轮 agent 被暂停/恢复，onFinish 触发多次） */
function mergeUsage(prev: LanguageModelUsage, curr: LanguageModelUsage): LanguageModelUsage {
  return {
    inputTokens: (prev.inputTokens ?? 0) + (curr.inputTokens ?? 0),
    outputTokens: (prev.outputTokens ?? 0) + (curr.outputTokens ?? 0),
    totalTokens: (prev.totalTokens ?? 0) + (curr.totalTokens ?? 0),
    inputTokenDetails: prev.inputTokenDetails ?? curr.inputTokenDetails,
    outputTokenDetails: prev.outputTokenDetails ?? curr.outputTokenDetails,
  };
}

/**
 * 从 endIdx 位置开始向前收集所有连续 user 消息，合并 parts 为一条。
 * 处理 [U1, U2, A1] 场景中 U1 不被遗漏的问题。
 */
function mergeAdjacentUserMessages(
  messages: readonly { role: string; parts: readonly unknown[] }[],
  endIdx: number,
): ZapvolMessage | undefined {
  if (endIdx < 0 || endIdx >= messages.length) return undefined;
  if (messages[endIdx].role !== "user") return undefined;

  // 向前找到第一条连续 user 消息
  let startIdx = endIdx;
  while (startIdx > 0 && messages[startIdx - 1].role === "user") {
    startIdx--;
  }

  // 单条 user 消息，直接返回
  if (startIdx === endIdx) return messages[endIdx] as ZapvolMessage;

  // 多条 user 消息，合并 parts
  const allParts = [];
  for (let i = startIdx; i <= endIdx; i++) {
    allParts.push(...messages[i].parts);
  }
  const base = messages[startIdx] as ZapvolMessage;
  return { ...base, parts: allParts } as ZapvolMessage;
}

// ============================================================================
// Service
// ============================================================================

export function createTaskExecutionService(db: Database) {
  const titleService = createTitleService(db);
  const creditService = createCreditService(db);
  const toolService = createToolService(db);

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
        const taskRow = await db.query.task.findFirst({
          where: and(eq(task.id, taskId), eq(task.userId, user.id)),
        });
        if (!taskRow) throw AppError.notFound("Task not found");

        // 2. Persist inbound message
        await this._persistInboundMessage(taskId, user, body, taskRow.messageCount);

        // 3. Load task data (messages + compactionMap)
        const taskMeta = taskRow.metadata as TaskMetadata | undefined;
        const { uiMessages, compactionMap, assistantMessageId, oldAssistantMessage } = await this._loadTaskData(taskId);
        const lastContextTokens = taskMeta?.contextUsage?.totalTokens;

        log.info("stream.starting", { taskId, msgCount: uiMessages.length, compactionEntries: compactionMap.size });

        // 3b. Resolve agent runtime config (tier + model + tools)
        const userTier = await creditService.getUserTier(user.id);
        const lastUserMsg = uiMessages.filter((m) => m.role === "user").pop();
        const explicitModelSlug = (lastUserMsg?.metadata as UserMetadata | undefined)?.modelId;

        const agentConfig = await toolService.resolveAgentConfig(user.id, userTier, explicitModelSlug);

        // Pre-stream credit check
        await creditService.checkQuota(user.id);

        // 4. Create abort controller
        const abortController = abortManager.create(taskId);

        let sandbox: NodeSandbox;
        let stepUsagesRef: StepUsageData[] = [];
        let compactionDeps: CompactionDeps | undefined;

        // 5. createUIMessageStream
        const uiStream = createUIMessageStream<ZapvolMessage>({
          originalMessages: uiMessages as ZapvolMessage[],
          generateId: () => assistantMessageId,
          execute: async ({ writer }) => {
            // 5a. Create context early — writer available immediately, sandbox injected later
            const context = zapvolContextSchema.parse({
              taskId,
              userId: user.id,
              writer,
            });
            context.addReminder("Never use emojis or special symbols in the output.");

            context.write(DataPartEvent.AGENT_INIT, {});

            // 5b. Title generation (async, non-blocking — only depends on taskId + first message text)
            const isNewTask = uiMessages.length <= 1;
            if (isNewTask) {
              const firstText = extractText(uiMessages[0]?.parts ?? []);
              void titleService.generateTitle(taskId, firstText).then((title) => {
                if (title) {
                  context.writeTransient(DataPartEvent.TITLE_UPDATED, { taskId, title });
                }
              });
            }

            // 5c. Init sandbox
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.SANDBOX_STARTING,
              type: "general",
            });
            sandbox = new NodeSandbox(taskId);
            await sandbox.ensureReady();
            context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.SANDBOX_READY, type: "general" });

            // Inject sandbox + workspace into context
            context.sandbox = sandbox;
            context.workspace = process.env.SANDBOX_WORKDIR?.trim() || sandbox.workspace;

            // 5d. Build compaction deps (shared by buildAgentStream + onFinish)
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

            // 5e. Connect MCP servers
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.CONNECTING_MCP,
              type: "general",
            });
            const mcpTools = await toolService.connectMcpTools(user.id, taskId);

            // 5f. Build agent stream and merge into writer
            const { stream: agentStream, stepUsages } = await buildAgentStream({
              context,
              messages: uiMessages as ZapvolMessage[],
              compactionMap,
              compactionDeps,
              lastContextTokens,
              assistantMessageId,
              modelId: agentConfig.modelId,
              tier: agentConfig.tier,
              maxSteps: agentConfig.maxSteps,
              toolKeys: agentConfig.toolKeys,
              abortSignal: abortController.signal,
              mcpTools,
            });
            stepUsagesRef = stepUsages;
            writer.merge(agentStream!);
          },

          // 6. onFinish — receives finalized messages with ALL parts (text + tool + reasoning)
          onFinish: async ({ messages, isAborted }) => {
            try {
              const lastMessage = messages?.[messages.length - 1];
              if (!lastMessage || lastMessage.role !== "assistant") {
                log.warn("assistant.no_message_on_finish", { taskId });
                return;
              }

              const assistantMessage = lastMessage as ZapvolMessage;

              const contextUsage = stepUsagesRef[stepUsagesRef.length - 1]?.usage;

              const { roundUsage } = await this._saveAssistantMessage(
                taskId,
                assistantMessage,
                abortController.signal.aborted || isAborted,
                oldAssistantMessage,
                contextUsage,
              );

              // 6b. Generate round compaction summary (异步，不阻塞)
              // 如果用户下次提问时还没生成完，step compactor 按常规处理（工具截断 + LLM 摘要）
              if (compactionDeps) {
                // 向前收集所有连续 user 消息（可能有多条），合并 parts
                const userMessage = mergeAdjacentUserMessages(messages, messages.length - 2);
                if (userMessage) {
                  void generateRoundSummary(compactionDeps, { user: userMessage, assistant: assistantMessage })
                    .then(async (compaction) => {
                      if (compaction) {
                        await db
                          .update(message)
                          .set({ compression: compaction })
                          .where(eq(message.id, assistantMessage.id));
                      }
                    })
                    .catch((err) => log.error("compaction.round_summary_failed", { taskId, error: err }));
                }
              }

              // 6c. Token usage persistence
              await saveTokenUsage(db, taskId, assistantMessage.id, stepUsagesRef);

              // 6c. Credit deduction
              if (roundUsage?.totalTokens) {
                void creditService.consume(user.id, taskId, roundUsage.totalTokens).catch((err) => {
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
            log.error("stream.error", { taskId, error });
            mcpClientManager.disconnectTask(taskId).catch(() => {});
            releaseTaskLock(taskId).catch(() => {});
            return error instanceof Error ? error.message : "An unexpected error occurred";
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

    /**
     * Load task data — mirrors myna's _loadTaskData.
     *
     * assistantMessageId logic:
     * - last message is user → new UUID (fresh assistant response)
     * - last message is assistant → reuse its ID (continuation/retry)
     */
    async _loadTaskData(taskId: string) {
      const dbMessages = await db.query.message.findMany({
        where: eq(message.taskId, taskId),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
      });

      const mapped = dbMessages.map(toMessage);

      const uiMessages = mapped.map((msg) => ({
        id: msg.id,
        role: msg.role,
        parts: msg.parts,
        metadata: msg.metadata,
      })) as ZapvolMessage[];

      const lastMessage = uiMessages[uiMessages.length - 1];
      if (!lastMessage) throw AppError.notFound("No messages found for task");

      // HITL 续写：最后一条是 assistant → 复用 ID + 保留旧消息用于 usage 累加
      // 新轮次：最后一条是 user → 新建 ID
      const isResume = lastMessage.role === "assistant";
      const assistantMessageId = isResume ? lastMessage.id : crypto.randomUUID();
      const oldAssistantMessage = isResume ? lastMessage : undefined;

      // 构建 compactionMap：assistant message ID → MessageCompaction
      const compactionMap = new Map<string, MessageCompaction>();
      for (const msg of mapped) {
        if (msg.role === "assistant" && msg.compaction) {
          compactionMap.set(msg.id, msg.compaction);
        }
      }

      return { uiMessages, compactionMap, assistantMessageId, oldAssistantMessage };
    },

    /**
     * Persist assistant message with full parts + metadata.
     *
     * HITL 场景下同一条 assistant message 会被多次保存（agent 暂停/恢复），
     * 此时 previousMessages 用于查找前一次的 usage 做累加。
     */
    async _saveAssistantMessage(
      taskId: string,
      assistantMessage: ZapvolMessage,
      isAborted: boolean,
      oldAssistantMessage?: ZapvolMessage,
      contextUsage?: LanguageModelUsage,
    ) {
      const metadata = (assistantMessage.metadata ?? {}) as AssistantMetadata;

      // HITL 续写：累加前一次的 usage
      if (metadata.totalUsage && oldAssistantMessage) {
        const prevUsage = (oldAssistantMessage.metadata as AssistantMetadata | undefined)?.totalUsage;
        if (prevUsage) {
          metadata.totalUsage = mergeUsage(prevUsage, metadata.totalUsage);
        }
      }

      if (isAborted) {
        metadata.aborted = true;
        metadata.abortedAt = Date.now();
      }

      const parts = assistantMessage.parts ?? [];
      const now = new Date();

      // Upsert assistant message
      // Check if this is a resume (message already exists) or first save.
      const existingAssistant = await db.query.message.findFirst({
        where: eq(message.id, assistantMessage.id),
      });
      const isNewMessage = !existingAssistant;

      const taskRow = await db.query.task.findFirst({ where: eq(task.id, taskId) });
      const currentCount = taskRow?.messageCount ?? 0;
      const nextSeq = currentCount + 1;

      if (isNewMessage) {
        await db.insert(message).values({
          id: assistantMessage.id,
          taskId,
          role: "assistant",
          parts,
          metadata,
          sequenceNumber: nextSeq,
        });
      } else {
        await db.update(message).set({ parts, metadata }).where(eq(message.id, assistantMessage.id));
      }

      // 更新 task（消息计数 + contextUsage 合并在一次 update 中）
      const msgCount = isNewMessage ? nextSeq : currentCount;

      // 保留已有的 task.metadata，合并 contextUsage
      const existingMeta = (taskRow?.metadata ?? {}) as Record<string, unknown>;
      const updatedMeta = contextUsage ? { ...existingMeta, contextUsage } : existingMeta;

      await db
        .update(task)
        .set({ messageCount: msgCount, metadata: updatedMeta, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId));

      log.info("assistant.saved", { taskId, messageId: assistantMessage.id, msgCount });
      return { roundUsage: metadata.totalUsage };
    },

    /**
     * Persist inbound message — mirrors myna's _persistInboundMessage.
     *
     * Body format (from buildSendMessagesRequest):
     * - { message: UIMessage } → new user message → upsert
     * - { toolInvocations: [...], messageId } → HITL response → update existing message parts
     */
    async _persistInboundMessage(
      taskId: string,
      _user: AuthUser,
      body: Record<string, unknown>,
      currentMessageCount: number,
    ) {
      if ("message" in body && body.message) {
        // User message: upsert (createOrUpdateMessage pattern from myna)
        const msg = body.message as { id: string; role: string; parts: unknown[]; metadata?: unknown };
        const nextSeq = currentMessageCount + 1;

        const parts = (msg.parts as { type: string; text?: string }[])
          .filter((p) => p.type === "text")
          .map((p) => ({ type: "text" as const, text: p.text ?? "" }));

        await db
          .insert(message)
          .values({
            id: msg.id,
            taskId,
            role: msg.role,
            parts: parts.length > 0 ? parts : [{ type: "text", text: "" }],
            metadata: msg.metadata ?? null,
            sequenceNumber: nextSeq,
          })
          .onConflictDoUpdate({
            target: message.id,
            set: {
              parts: parts.length > 0 ? parts : [{ type: "text", text: "" }],
              metadata: msg.metadata ?? null,
            },
          });

        await db
          .update(task)
          .set({ messageCount: nextSeq, isActive: true, lastMessageAt: new Date(), updatedAt: new Date() })
          .where(eq(task.id, taskId));

        log.info("inbound.user", { taskId, messageId: msg.id, seq: nextSeq });
      } else if ("toolInvocations" in body && body.toolInvocations) {
        // Tool invocation results: update existing assistant message parts
        const { messageId, toolInvocations } = body as { messageId?: string; toolInvocations: unknown[] };
        if (!messageId || !toolInvocations?.length) return;

        const existingMsg = await db.query.message.findFirst({
          where: and(eq(message.id, messageId), eq(message.taskId, taskId)),
        });

        if (!existingMsg) {
          log.warn("inbound.tool_msg_not_found", { taskId, messageId });
          return;
        }

        // Merge tool results into existing message parts
        const toolMap = new Map(toolInvocations.map((t) => [(t as { toolCallId: string }).toolCallId, t]));
        const updatedParts = (existingMsg.parts as unknown[]).map((part) => {
          const p = part as { toolCallId?: string };
          const matching = p.toolCallId ? toolMap.get(p.toolCallId) : undefined;
          return matching ? { ...(part as object), ...(matching as object) } : part;
        });

        await db.update(message).set({ parts: updatedParts }).where(eq(message.id, messageId));
        log.info("inbound.tool_result", { taskId, messageId });
      }
      // No "message" or "toolInvocations" → auto-send with no new content → skip persist
    },
  };
}

export type TaskExecutionService = ReturnType<typeof createTaskExecutionService>;

// ============================================================================
// Token usage persistence
// ============================================================================

async function saveTokenUsage(db: Database, taskId: string, messageId: string, stepUsages: StepUsageData[]) {
  if (stepUsages.length === 0) return;
  try {
    const promises: Promise<unknown>[] = [];

    // Per-step usage rows
    if (stepUsages.length > 0) {
      promises.push(
        db.insert(taskTokenUsage).values(
          stepUsages.map((step) => ({
            taskId,
            messageId,
            model: "",
            totalTokens: step.usage.totalTokens ?? 0,
            inputTokens: step.usage.inputTokens ?? 0,
            outputTokens: step.usage.outputTokens ?? 0,
            stepIndex: step.stepIndex,
            finishReason: step.finishReason,
          })),
        ),
      );
    }

    await Promise.all(promises);
  } catch (error) {
    createLogger("token-usage").error("save_failed", { taskId, error });
  }
}

// ============================================================================
// Helpers
// ============================================================================

function extractText(parts: unknown[]): string {
  return (parts as { type: string; text?: string }[])
    .filter((p) => p.type === "text" && p.text)
    .map((p) => p.text!)
    .join("\n");
}
