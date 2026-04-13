/**
 * Desktop agent handler — mirrors server task-orchestrator.ts
 *
 * Uses createUIMessageStream({ execute, onFinish }) pattern:
 * - execute: sandbox init, build agent stream → writer.merge()
 * - onFinish: receives finalized messages with ALL parts → persist to DB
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

import type { TaskMetadata, ZapvolMessage } from "@zapvol/common";
import { AgentStateKey, DataPartEvent, extractContentForTitle } from "@zapvol/common";
import {
  createCompactionDeps,
  createMemoryService,
  createModel,
  extractMemories,
  getMemoryWorkspace,
  NodeSandbox,
  registerCoreTools,
  runAgentStream,
  toUIMessageStream,
  zapvolContextSchema,
  type AgentConfigServiceInstance,
  type ApiKeyServiceInstance,
  type CompactionDeps,
  type Logger,
  type StepUsageData,
  type StreamWriter,
  type TaskServiceInstance,
  type TitleServiceInstance,
} from "@zapvol/backend";

const LOCAL_USER = "local-user";

/** Map of taskId → AbortController for active agent runs */
const activeRuns = new Map<string, AbortController>();

let toolsRegistered = false;
function ensureToolsRegistered() {
  if (toolsRegistered) return;
  registerCoreTools();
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
  taskService: TaskServiceInstance,
  titleService: TitleServiceInstance,
  apiKeyService: ApiKeyServiceInstance,
  agentConfigService: AgentConfigServiceInstance,
  log: Logger,
  getWindow: () => BrowserWindow | null,
) {
  ensureToolsRegistered();

  ipcMain.handle(
    "agent:run",
    async (_event, params: { message: Record<string, unknown>; chatId: string; modelId?: string }) => {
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
        await taskService.persistInboundMessage(taskId, body, taskDetail.messageCount);

        // 2. Load task data from DB (messages, compactionMap, assistantMessageId, metadata)
        const { uiMessages, compactionMap, assistantMessageId, oldAssistantMessage, taskMetadata } =
          await taskService.loadTaskData(taskId);
        const taskMeta = taskMetadata as TaskMetadata | null;
        const lastContextTokens = taskMeta?.contextTokens;
        const priorCompactedCount = taskMeta?.compactedRoundCount;
        const priorCompactedToolIds = taskMeta?.compactedToolIds;
        const priorCompactedStageIds = taskMeta?.compactedStageIds;

        log.info("stream.starting", { taskId, msgCount: uiMessages.length, compactionEntries: compactionMap.size });

        // 3. Shared mutable refs — written inside execute, read in onFinish
        const streamStartedAt = Date.now();
        const sandbox = new NodeSandbox(taskId);
        let stepUsagesRef: StepUsageData[] = [];
        let compactionDeps: CompactionDeps | undefined;
        let contextRef: Awaited<ReturnType<typeof zapvolContextSchema.parse>> | undefined;
        let getCompactedRoundCountRef: (() => number) | undefined;
        let getCompactedToolIdsRef: (() => string[]) | undefined;
        let getCompactedStageIdsRef: (() => string[]) | undefined;

        // 4. Resolve agent config
        // Extract model from last user message in DB (same as server task-orchestrator)
        const lastUserMsg = uiMessages.filter((m) => m.role === "user").pop();
        const explicitModelSlug = (lastUserMsg?.metadata as { modelId?: string } | undefined)?.modelId;

        const providerKeys = await apiKeyService.loadProviderKeys(LOCAL_USER);
        const hasUserKeys = Object.keys(providerKeys).length > 0;

        const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(LOCAL_USER));
        const [agentConfig] = await Promise.all([
          agentConfigService.resolveAgentConfig(LOCAL_USER, hasUserKeys ? "pro" : "lite", explicitModelSlug),
          sandbox.ensureReady(),
          memorySandbox.ensureReady(),
        ]);
        const memoryIndex = await createMemoryService({ sandbox: memorySandbox, log }).loadIndex();

        // 5. createUIMessageStream — same pattern as server
        const uiStream = createUIMessageStream<ZapvolMessage>({
          originalMessages: uiMessages as ZapvolMessage[],
          generateId: () => assistantMessageId,

          execute: async ({ writer }) => {
            // Wrap UIMessageStreamWriter → StreamWriter for ZapvolContext
            const context = zapvolContextSchema.parse({
              taskId,
              userId: LOCAL_USER,
              sandbox,
              memorySandbox,
              writer: toStreamWriter(writer),
            });
            contextRef = context;
            context.write(DataPartEvent.AGENT_INIT, {});

            // Title generation (fire-and-forget, first message only)
            if (uiMessages.length <= 1) {
              const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
              void titleService.generateTitle(taskId, firstText).then((title) => {
                if (title) context.writeTransient(DataPartEvent.TITLE_UPDATED, { taskId, title });
              });
            }

            context.workspace = sandbox.workspace;

            // Build compaction deps
            compactionDeps = createCompactionDeps({
              taskId,
              sandbox,
              createModel: (modelId: string) => createModel(modelId, hasUserKeys ? providerKeys : undefined),
              contextWindow: agentConfig.contextWindow,
              compactionModelId: agentConfig.compactionModelId,
              logger: log,
            });

            // Build agent stream and merge into writer
            context.writeTransient(DataPartEvent.AGENT_STATE, {
              text: AgentStateKey.BUILDING_AGENT,
              type: "progress",
            });

            const { agentResult, stepUsages, getCompactedRoundCount, getCompactedToolIds, getCompactedStageIds } =
              await runAgentStream({
                context,
                modelId: agentConfig.modelId,
                maxSteps: agentConfig.maxSteps,
                toolKeys: agentConfig.toolKeys,
                stopConditions: agentConfig.stopConditions,
                providerKeys: hasUserKeys ? providerKeys : undefined,
                memory: memoryIndex || undefined,
                // Messages
                messages: uiMessages as ZapvolMessage[],
                assistantMessageId,
                // Compaction
                compactionMap,
                compactionDeps,
                lastContextTokens,
                priorCompactedCount,
                priorCompactedToolIds,
                priorCompactedStageIds,
                // Execution
                abortSignal: abortController.signal,
              });
            stepUsagesRef = stepUsages;
            getCompactedRoundCountRef = getCompactedRoundCount;
            getCompactedToolIdsRef = getCompactedToolIds;
            getCompactedStageIdsRef = getCompactedStageIds;

            const agentStream = toUIMessageStream(agentResult, {
              context,
              modelId: agentConfig.modelId,
              assistantMessageId,
              createdAt: streamStartedAt,
              messages: uiMessages as ZapvolMessage[],
            });
            writer.merge(agentStream);
          },

          // onFinish — receives finalized messages with ALL parts
          onFinish: async ({ messages, isAborted }) => {
            try {
              const lastMessage = messages?.[messages.length - 1];
              if (!lastMessage || lastMessage.role !== "assistant") {
                log.warn("assistant.no_message_on_finish", { taskId });
                return;
              }

              const assistantMessage = lastMessage as ZapvolMessage;
              const contextUsage = stepUsagesRef[stepUsagesRef.length - 1]?.usage;

              // Finalize round: persist message, accumulate usage, update task metadata
              await taskService.finalizeRound(
                taskId,
                assistantMessage,
                abortController.signal.aborted || isAborted,
                oldAssistantMessage,
                contextUsage,
                getCompactedRoundCountRef?.(),
                getCompactedToolIdsRef?.(),
                getCompactedStageIdsRef?.(),
              );

              // Compaction summary (fire-and-forget)
              if (compactionDeps) {
                void taskService.generateCompactionSummary(
                  taskId,
                  messages as ZapvolMessage[],
                  assistantMessage,
                  compactionDeps,
                );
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

              // Memory extraction (fire-and-forget)
              if (contextRef?.memorySandbox && compactionDeps) {
                void extractMemories({
                  messages: messages as ZapvolMessage[],
                  memorySandbox: contextRef.memorySandbox,
                  createModel: compactionDeps.createModel,
                  compactionModelId: compactionDeps.compactionModelId,
                  log,
                });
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
            log.error("stream.error", { taskId, error });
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
        log.error("agent.run_failed", { taskId, error });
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
