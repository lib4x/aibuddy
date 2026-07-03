/**
 * Desktop agent handler — mirrors server task-orchestrator.ts
 *
 * Uses createUIMessageStream({ execute, onEnd }) pattern:
 * - execute: sandbox init, build agent stream → writer.merge()
 * - onEnd: receives finalized messages with ALL parts → persist to DB
 *
 * Desktop-specific: no distributed lock, no Redis resume, no credit check.
 * Stream is piped via IPC instead of HTTP SSE.
 *
 * Data-part events (AGENT_STATE, TITLE_UPDATED, etc.) are written into the
 * UIMessageStreamWriter — they travel inside the SSE stream alongside message
 * chunks, so the renderer receives them through the same `agent:chunk` channel.
 */

import { createUIMessageStream, createUIMessageStreamResponse, type UIMessageStreamWriter } from "ai";
import { ipcMain, type BrowserWindow } from "electron";

import type { ReasoningEffort, ReceivedMessageInput, ZapvolMessage } from "@zapvol/common";
import {
  AgentStateKey,
  DataPartEvent,
  extractContentForTitle,
  isReasoningEffort,
  receivedMessageSchema,
  terminalizePendingToolParts,
} from "@zapvol/common";
import {
  addBaselineReminder,
  applyContextWorkspace,
  createAgentContext,
  createBrowserBridgeFromPool,
  createCompactionDeps,
  createCompactionEngine,
  createCompactionModelFactory,
  createInlineJobQueue,
  createSandbox,
  createUserMemoryService,
  describeContextLength,
  describeError,
  extractMemories,
  initToolRegistry,
  injectUserSkills,
  isContextLengthError,
  runAgentLoop,
  toAgentUIMessageStream,
  type AgentConfigService,
  type ApiKeyService,
  type BrowserBridgePool,
  type CompactionDeps,
  type JobQueue,
  type KanbanService,
  type Logger,
  type StepUsageData,
  type StreamWriter,
  type TaskService,
  type TitleService,
  type ZapvolContext,
} from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { createTaskCompactionLogRepository } from "../repositories/task-compaction-log-repository";
import { createTaskCompactionRepository } from "../repositories/task-compaction-repository";
import { createTaskCompactionSnapshotRepository } from "../repositories/task-compaction-snapshot-repository";
import { createTaskToolCompactionRepository } from "../repositories/task-tool-compaction-repository";

const LOCAL_USER = "local-user";

/** Map of taskId → AbortController for active agent runs */
const activeRuns = new Map<string, AbortController>();

let toolsRegistered = false;
function ensureToolsRegistered() {
  if (toolsRegistered) return;
  initToolRegistry();
  toolsRegistered = true;
}

/**
 * Adapt UIMessageStreamWriter to StreamWriter interface.
 *
 * Data-part events are encoded into the SSE stream so the renderer
 * receives them through the existing `agent:chunk` IPC channel —
 * no extra IPC channel needed.
 */
function toStreamWriter(writer: UIMessageStreamWriter): StreamWriter {
  return {
    write(event) {
      writer.write(event);
    },
  };
}

/**
 * Module-level factory for the title Promise callback.
 *
 * Defined at module scope so the returned closure can only reach its two
 * parameters (`taskId`, `writer`) — it cannot pin the execute callback's
 * locals (context, uiMessages, agent, etc.) past title resolution, which
 * may arrive well after the agent stream has already finished.
 */
function emitTitleWhenReady(titlePromise: Promise<string | null>, taskId: string, writer: StreamWriter): void {
  void titlePromise.then((title) => {
    if (!title) return;
    writer.write({ type: `data-${DataPartEvent.TITLE_UPDATED}`, data: { taskId, title }, transient: true });
  });
}

/** Read SSE byte stream and pipe chunks to renderer via IPC */
async function pipeStreamToRenderer(stream: ReadableStream<Uint8Array>, win: BrowserWindow, taskId: string) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      win.webContents.send("agent:chunk", decoder.decode(value, { stream: true }));
    }
    win.webContents.send("agent:done", { taskId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Agent stream failed";
    win.webContents.send("agent:error", { error: message, taskId });
  } finally {
    reader.releaseLock();
    activeRuns.delete(taskId);
  }
}

export function registerAgentHandlers(
  taskService: TaskService,
  titleService: TitleService,
  apiKeyService: ApiKeyService,
  agentConfigService: AgentConfigService,
  browserBridgePool: BrowserBridgePool,
  kanbanService: KanbanService,
  log: Logger,
  getWindow: () => BrowserWindow | null,
  db: DesktopDatabase,
) {
  // compaction repos — constructed once per handler registration.
  // Consumed by createCompactionDeps below.
  const compactionRepo = createTaskCompactionRepository(db);
  const compactionJobRepo = createTaskCompactionLogRepository(db);
  const toolCompactionRepo = createTaskToolCompactionRepository(db);
  const snapshotRepo = createTaskCompactionSnapshotRepository(db);
  const jobQueue: JobQueue = createInlineJobQueue(log);
  ensureToolsRegistered();

  ipcMain.handle(
    "agent:run",
    async (_event, params: { message: ReceivedMessageInput; chatId: string; modelId?: string }) => {
      const win = getWindow();
      if (!win) return;

      const { message: body, chatId: taskId } = params;

      // Abort any existing run for this task
      const existing = activeRuns.get(taskId);
      if (existing) {
        existing.abort();
        activeRuns.delete(taskId);
      }

      const abortController = new AbortController();
      activeRuns.set(taskId, abortController);

      try {
        // 1. Persist inbound message (like server does before streaming)
        const taskDetail = await taskService.get(LOCAL_USER, taskId);
        await taskService.saveReceivedMessage(taskId, body, taskDetail.messageCount);

        // 2. Load task data from DB (messages, resume detection)
        const { uiMessages, assistantMessageId, oldAssistantMessage } = await taskService.loadTaskData(taskId);

        log.info("stream.starting", { taskId, msgCount: uiMessages.length });

        // 3. Shared mutable refs — written inside execute, read in onFinish
        const streamStartedAt = Date.now();
        const sandbox = createSandbox({ id: taskId });
        let stepUsagesRef: StepUsageData[] = [];
        let compactionDeps: CompactionDeps | undefined;
        let contextRef: ZapvolContext | undefined;
        // 4. Resolve agent config — model is bound to the task (slug + provider),
        // captured at create and immutable. Resolve from the task, NOT per-message
        // metadata, so it can't change across turns (same as server orchestrator).
        // Null (legacy task) falls back to the tier default in buildAgentConfig.
        const modelSlug = taskDetail.modelSlug ?? undefined;
        const modelProvider = taskDetail.modelProvider ?? undefined;
        // Approval mode is task-bound too (captured at create, immutable) — the
        // loadout filter resolves from the task, not per-message metadata.
        const approvalMode = taskDetail.approvalMode ?? undefined;
        // Compaction engine is task-bound too (captured at create, immutable) — the
        // read/write paths must agree on one engine, so it resolves from the task.
        const compactionEngine = taskDetail.compactionEngine ?? undefined;
        // 思考模式是 per-message(不像 model / approval 需 task-bound):从本轮用户消息的
        // metadata.reasoning 读取。缺失 / tool-result 回传 → undefined → 默认 "none"。
        const rawReasoning = "message" in body ? body.message.metadata?.reasoning : undefined;
        const reasoning: ReasoningEffort | undefined = isReasoningEffort(rawReasoning) ? rawReasoning : undefined;

        // Desktop tier: "pro" if user has any API key, "lite" otherwise
        const allKeys = await apiKeyService.loadProviderKeys(LOCAL_USER);
        const desktopTier = Object.keys(allKeys).length > 0 ? "pro" : "lite";

        // Memory service: per-user persistent (fs-backed) store owned internally.
        const memoryService = createUserMemoryService({ userId: LOCAL_USER, log });
        const [agentConfig] = await Promise.all([
          agentConfigService.buildAgentConfig(
            LOCAL_USER,
            desktopTier,
            modelSlug,
            modelProvider,
            approvalMode,
            compactionEngine,
            reasoning,
          ),
          sandbox.ensureReady(),
        ]);

        // Compaction credential is decided in buildAgentConfig (BYOK → main model's key;
        // platform → gateway). Reuse it here for the session compaction deps.
        const compactionUserKeys = agentConfig.compactionUserKeys;

        const memoryIndex = await memoryService.loadIndex();

        // 5. createUIMessageStream — same pattern as server
        const uiStream = createUIMessageStream<ZapvolMessage>({
          originalMessages: uiMessages as ZapvolMessage[],
          generateId: () => assistantMessageId,

          execute: async ({ writer }) => {
            // Wrap UIMessageStreamWriter → StreamWriter once; reuse for context + title emitter
            const streamWriter = toStreamWriter(writer);
            const context = createAgentContext({
              taskId,
              userId: LOCAL_USER,
              sandbox,
              writer: streamWriter,
              toolDeps: {
                memoryService,
                browserBridge: createBrowserBridgeFromPool(browserBridgePool, LOCAL_USER),
                kanbanService,
              },
            });
            contextRef = context;
            // Transient — same reasoning as task-orchestrator.ts: no client consumer,
            // and persisting it materializes an empty assistant bubble that pushes
            // the thinking indicator's position around. See server-side comment for details.
            context.writeTransient(DataPartEvent.AGENT_INIT, {});
            addBaselineReminder(context);

            // Title generation (fire-and-forget, first message only) — module-level
            // emitter ensures the Promise callback can't pin context / uiMessages.
            if (uiMessages.length <= 1) {
              const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
              emitTitleWhenReady(titleService.generateTitle(taskId, firstText), taskId, streamWriter);
            }

            applyContextWorkspace(context, sandbox);

            // Build compaction deps
            compactionDeps = createCompactionDeps({
              taskId,
              sandbox,
              // Task-bound engine (captured at create, immutable). MUST match the read
              // path (agent-loop's createCompactionDeps) — otherwise a v3 task reads with
              // the v3 engine but summarizes with rolling, corrupting context. See
              // compaction/engine.ts.
              compactionEngine,
              createModel: createCompactionModelFactory({ userKeys: compactionUserKeys }),
              contextWindow: agentConfig.contextWindow,
              userId: compactionUserKeys ? LOCAL_USER : undefined,
              compactionModel: agentConfig.compactionModel,
              logger: log,
              // compaction repos.
              compactionRepo,
              compactionJobRepo,
              toolCompactionRepo,
              snapshotRepo,
            });

            // view_turn tool reads from compactionRepo via toolDeps; agent-loop also
            // pulls the repos off context.toolDeps to build its in-loop compactionDeps
            // (buildTurnInput decision context + the tool-compaction / v3 snapshot stores).
            context.toolDeps.compactionRepo = compactionRepo;
            context.toolDeps.toolCompactionRepo = toolCompactionRepo;
            context.toolDeps.snapshotRepo = snapshotRepo;

            // Build agent stream and merge into writer
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.AGENT_BUILDING,
              type: "progress",
            });

            // User-explicit skill activation (`/skill-name` protocol) —— validate names,
            // produce directive reminder; model loads each via view_skill progressively.
            const injectedMessages = await injectUserSkills({
              messages: uiMessages as ZapvolMessage[],
              context,
              log,
            });

            const runResult = await runAgentLoop({
              context,
              config: agentConfig,
              logger: log,
              input: {
                messages: injectedMessages,
                memory: memoryIndex || undefined,
              },
              control: { abortSignal: abortController.signal },
            });
            stepUsagesRef = runResult.stepUsages;

            // agent.stream() 已发起,等 LLM 首字节。
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.AGENT_RUNNING,
              type: "progress",
            });

            const uiStream = toAgentUIMessageStream(runResult.agentStream, {
              context,
              modelId: agentConfig.modelId,
              assistantMessageId,
              createdAt: streamStartedAt,
              messages: uiMessages as ZapvolMessage[],
            });
            writer.merge(uiStream);
          },

          // onEnd — receives finalized messages with ALL parts
          onEnd: async ({ messages, isAborted }) => {
            try {
              const lastMessage = messages?.[messages.length - 1];
              if (!lastMessage || lastMessage.role !== "assistant") {
                log.warn("assistant.no_message_on_finish", { taskId });
                return;
              }

              const assistantMessage = lastMessage as ZapvolMessage;

              // 优雅 abort 下在途工具停在 input-available 的孤儿 part —— 收尾成终态,否则前端永久
              // shimmer。判定与 finalizeTurn 的中断判定同源(signal.aborted || isAborted)。镜像 server。
              if ((abortController.signal.aborted || isAborted) && Array.isArray(assistantMessage.parts)) {
                assistantMessage.parts = terminalizePendingToolParts(assistantMessage.parts, "Cancelled");
              }

              // Finalize round: persist message, accumulate usage, update task metadata
              await taskService.finalizeTurn(
                taskId,
                assistantMessage,
                abortController.signal.aborted || isAborted,
                oldAssistantMessage,
              );

              // Turn-end compaction (background). The engine enqueues the summarization job
              // (inline queue runs the closure directly — ordering-deferral errors are
              // logged + dropped). The summarize writes task_compaction; it NEVER writes
              // task_message. No compactionRepo → finalizeTurn no-ops. Mirrors the server.
              if (compactionDeps) {
                await createCompactionEngine(compactionDeps)
                  .finalizeTurn({
                    assistantId: assistantMessage.id,
                    modelId: agentConfig.modelId,
                    jobQueue,
                  })
                  .catch((err) => log.error("compaction.finalize_turn_failed", { taskId, err }));
              }

              // Save execution records (token usage + subagent)
              const subagentExecs = contextRef?.subagentExecutions ?? [];
              await taskService.saveExecutionRecords(
                taskId,
                LOCAL_USER,
                assistantMessage.id,
                stepUsagesRef,
                subagentExecs,
              );

              // Memory extraction (background)
              if (contextRef?.toolDeps.memoryService && compactionDeps) {
                jobQueue.enqueue(
                  "memory.extract",
                  {
                    taskId,
                    userId: LOCAL_USER,
                    assistantMessageId: assistantMessage.id,
                    compactionModelId: compactionDeps.compactionModel.id,
                  },
                  () =>
                    extractMemories({
                      messages: messages as ZapvolMessage[],
                      memoryService: contextRef!.toolDeps.memoryService!,
                      createModel: compactionDeps!.createModel,
                      compactionModelId: compactionDeps!.compactionModel.id,
                      log,
                    }),
                );
              }

              log.info("assistant.persisted", {
                taskId,
                messageId: assistantMessage.id,
                steps: stepUsagesRef.length,
              });
            } catch (error) {
              log.error("assistant.persist_failed", { taskId, error });
            } finally {
              activeRuns.delete(taskId);
            }
          },

          onError: (error) => {
            // 状态机 §8.4.5 D2：context length 超限给用户友好提示，避免 raw stack
            if (isContextLengthError(error)) {
              const description = describeContextLength(error);
              log.error("compaction.context_length_exceeded", { taskId, ...description.logContext });
              activeRuns.delete(taskId);
              return description.userMessage;
            }
            log.error("stream.error", { taskId, err: describeError(error) });
            activeRuns.delete(taskId);
            return error instanceof Error ? error.message : "An unexpected error occurred";
          },
        });

        // 6. Convert protocol stream → SSE bytes, then pipe via IPC
        const sseResponse = createUIMessageStreamResponse({ stream: uiStream });
        if (sseResponse.body) {
          void pipeStreamToRenderer(sseResponse.body, win, taskId);
        } else {
          win.webContents.send("agent:error", { error: "Empty stream response", taskId });
          activeRuns.delete(taskId);
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Failed to start agent";
        log.error("agent.run_failed", { taskId, err: describeError(error) });
        win.webContents.send("agent:error", { error: errorMessage, taskId });
        activeRuns.delete(taskId);
      }
    },
  );

  ipcMain.handle("agent:abort", async (_event, chatId: string) => {
    const controller = activeRuns.get(chatId);
    if (controller) {
      controller.abort();
      activeRuns.delete(chatId);
    }
  });
}
