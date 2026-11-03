/**
 * runTaskTurn — the transport-neutral body of ONE task agent turn.
 *
 * This is the setup + stream orchestration that used to be hand-copied into every
 * host (server `task-runner.runTaskTurnAsUIStream`, desktop `agent-handler`) and drifted.
 * It acquires the task lock, persists nothing (preflight owns the durable write),
 * loads the turn, prepares the sandbox, builds the runtime context + tool loadout,
 * runs the ReAct loop, and — on stream end — settles the turn via the already-shared
 * {@link finalizeTaskTurn}. It returns the transport-neutral
 * `ReadableStream<UIMessageChunk>`; the caller frames it (SSE / WS / IPC / Redis store).
 *
 * Host differences are injected via capability boundaries in {@link RunTaskTurnDeps}:
 * execution control, user policy, context preparation, tools, and lifecycle hooks.
 *
 * What stays in the host (NOT here): the transport (how the stream is delivered /
 * recovered) and the durable preflight write (ownership / quota → HTTP 4xx).
 */

import { createUIMessageStream } from "ai";

import {
  AgentStateKey,
  asUIMessages,
  DataPartEvent,
  extractContentForTitle,
  TOOL_NAME_TEAM,
  type AppMessage,
  type AppUIMessage,
  type KnowledgeDocInfo,
  type ReceivedMessageInput,
  type UserTier,
} from "@aibuddy/common";
import { createModel } from "@aibuddy/ai";
import { AppError, describeContextLength, describeError, formatErrorLine, isContextLengthError } from "@aibuddy/errors";
import { createScopedKnowledgeService } from "@aibuddy/knowledge";
import type { Logger } from "@aibuddy/logger";
import { createUserMemoryService, MEMORY_RECALL_MODEL_ID } from "@aibuddy/memory";
import { createSandbox, type ISandbox } from "@aibuddy/sandbox";

import {
  addSetupReminders,
  buildAgentInstructions,
  buildCompactionDeps,
  createRuntimeContext,
  getSandboxWorkspace,
  injectUserSkills,
  MAIN_INSTRUCTIONS,
  runAgentLoop,
  sanitizeUserReminders,
  toAgentUIMessageStream,
  toStreamWriter,
  tryAttachToolDiscovery,
  type AgentCompactionRepos,
  type CompactionDeps,
  type RuntimeContext,
  type Scenario,
  type StepUsageData,
  type StreamWriter,
  type SubagentRecord,
} from "../../agent";
import type { JobQueue } from "../../infra/job-queue";
import type { TaskLock } from "../../infra/task-lock";
import { seedUploadsIntoSandbox, type StagedUploadStore } from "../../infra/upload-staging";
import type { PreferenceService } from "../preference-service";
import type { TaskService } from "../task-service";
import type { TitleService } from "../title-service";
import type { AgentConfigService } from "./agent-config-service";
import { aggregateUsageByModel, type ModelUsageSlice } from "./billing-usage";
import { finalizeTaskTurn } from "./finalize-task-turn";
import type { TurnCapabilities } from "./turn-capabilities";

/** The turn-end lifecycle verdict a host turns into its own event (WS / IPC). */
export type TaskTurnEventKind = "aborted" | "errored" | "hitl" | "completed";

/** Minimal abort-controller registry the turn needs — a subset of {@link AbortRegistry}. */
export interface TurnAbortRegistry {
  create(taskId: string): AbortController;
  remove(taskId: string): void;
}

/** Cross-process abort relay (server: Redis pub/sub). Absent ⇒ purely in-process abort. */
export interface RemoteAbortPort {
  /** Subscribe to remote aborts for one task; returns an unsubscribe fn. */
  subscribe(taskId: string, onAbort: () => void): () => void;
  /** Durable "was a Stop requested before this run subscribed?" check. */
  isRequested(taskId: string): Promise<boolean>;
}

/** Post-finalize background side effects a host owns (server: credit consume + resource indexing). */
export interface TaskTurnFinalizedInfo {
  taskId: string;
  userId: string;
  assistantMessage: AppMessage;
  /** Accumulated (cumulative) usage for this message so far — main turn only, from finalizeTurn. */
  roundUsage: { totalTokens?: number } | null;
  /**
   * Cumulative main-turn tokens already accounted before THIS round (0 on the first
   * round; the prior message's total on a HITL resume). `roundUsage.totalTokens −
   * priorTokens` = this round's own main tokens — lets the host bill each HITL round
   * exactly once instead of no-op'ing on the message-level idempotency key.
   */
  priorTokens: number;
  /**
   * THIS round's own main-turn usage, aggregated per model (for cost-based billing).
   * From the current invocation's step usages (already per-round, so no delta needed).
   */
  mainUsage: ModelUsageSlice[];
  subagentExecs: SubagentRecord[];
}

export interface RunTaskTurnParams {
  taskId: string;
  userId: string;
  body: ReceivedMessageInput;
  /** The run's scenario (e.g. the workbench company a background enrich run targets). In-memory, not persisted. */
  scenario?: Scenario;
}

/**
 * Static per-host feature toggles — assembled once with the deps, never varied per call.
 * Kept separate from injected collaborators (project convention: `Options` ≠ `Deps`).
 */
export interface RunTaskTurnOptions {
  /** Connect + attach MCP tools for the turn. Absent/false ⇒ no MCP (desktop). */
  withMcp?: boolean;
  /** Build subagent definitions for the turn. Absent/false ⇒ no subagents (desktop). */
  withSubagents?: boolean;
  /** Abort reason string that marks a run `interrupted` (rolling deploy) vs `aborted`. */
  shutdownAbortReason?: string;
}

/** Concurrency and cancellation controls for one task turn. */
export interface TaskTurnControl {
  taskLock: TaskLock;
  abortRegistry: TurnAbortRegistry;
  /** Cross-process abort relay. Absent means cancellation is in-process only. */
  remoteAbort?: RemoteAbortPort;
}

/** Host policy governing whether and at what tier a user can run a turn. */
export interface TaskTurnPolicy {
  resolveTier(userId: string): Promise<UserTier>;
  /** Pre-run quota gate. Absent means the host does not enforce a quota. */
  checkQuota?(userId: string): Promise<void>;
}

/** Host resources used to assemble the turn's runtime context. */
export interface TaskTurnContextDeps {
  /** Per-host compaction repos (server includes taskBudgetRepo; desktop omits it). */
  compactionRepos: AgentCompactionRepos;
  /** Seed uploaded files into the sandbox. Absent means uploads are unsupported. */
  stagedUploads?: StagedUploadStore;
  /** Global default preference instructions. Absent means no defaults are injected. */
  preferenceService?: PreferenceService;
}

/** Host-owned effects emitted at task-turn lifecycle boundaries. */
export interface TaskTurnLifecycle {
  /** Optional host execution clock. Called inside the task lock, once per resume; cleanup receives the stream end time. */
  onExecutionStart?(taskId: string, userId: string, messageId: string): Promise<(endedAt: number) => Promise<void>>;
  /** Release host resources after the stream settles. */
  onCleanup?(taskId: string): void;
  /** Emit the turn-end lifecycle event. */
  onTaskEvent?(
    taskId: string,
    userId: string,
    event: { kind: TaskTurnEventKind; finishReason: string | undefined; errorMessage?: string },
  ): void;
  /** Run host-owned background effects after finalization. */
  onFinalized?(info: TaskTurnFinalizedInfo): void;
}

export interface RunTaskTurnDeps {
  // Core collaborators that coordinate the turn.
  taskService: TaskService;
  titleService: TitleService;
  agentConfigService: AgentConfigService;
  jobQueue: JobQueue;

  control: TaskTurnControl;
  policy: TaskTurnPolicy;
  context: TaskTurnContextDeps;
  /** Tool capabilities forwarded to the agent loop. */
  capabilities: TurnCapabilities;
  lifecycle?: TaskTurnLifecycle;
  /** Static per-host feature toggles. Absent ⇒ all off (desktop). */
  options?: RunTaskTurnOptions;
  log?: Logger;
}

/**
 * Module-level factory for the title Promise callback — declared here so the
 * returned closure can only reach `taskId` + `writer`, never the execute callback's
 * heavy locals (context, uiMessages), which title resolution (1-10s) would otherwise pin.
 */
function emitTitleWhenReady(titlePromise: Promise<string | null>, taskId: string, writer: StreamWriter): void {
  void titlePromise.then((title) => {
    if (!title) return;
    writer.write({ type: `data-${DataPartEvent.TITLE_UPDATED}`, data: { taskId, title }, transient: true });
  });
}

/**
 * Does an assistant message carry anything worth rendering? Text / reasoning count
 * only when non-empty; tool / file / source parts always count; structural markers
 * don't. Skips persisting an empty assistant turn from an early abort (Stop before output).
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

/** Mutable state shared across the stream's execute / onEnd / onError callbacks. */
interface ExecutionSession {
  abortController: AbortController;
  streamStartedAt: number;
  stepUsages: StepUsageData[];
  compactionDeps?: CompactionDeps;
  context?: RuntimeContext;
  memoryService?: ReturnType<typeof createUserMemoryService>;
  memoryExtractionModel?: {
    languageModel: ReturnType<typeof createModel>;
    modelId: string;
    credentialSource: "platform" | "user";
  };
  resolvedModelId?: string;
  error?: string;
}

/** Parallel resolution: tier-derived agent config, subagent defs (optional), sandbox readiness. */
async function buildAgentSetup(
  deps: RunTaskTurnDeps,
  userId: string,
  sandbox: ISandbox,
  modelSlug: string | undefined,
  modelProvider: string | undefined,
  planningMode: Parameters<AgentConfigService["buildAgentRuntime"]>[4],
  knowledgeDocs: readonly KnowledgeDocInfo[],
  scenario: Parameters<AgentConfigService["buildAgentRuntime"]>[5],
) {
  const tier = await deps.policy.resolveTier(userId);
  const [agentRuntime, subagentDefs] = await Promise.all([
    deps.agentConfigService.buildAgentRuntime(userId, tier, modelSlug, modelProvider, planningMode, scenario),
    deps.options?.withSubagents
      ? deps.agentConfigService.buildSubagentDefs(userId, tier, { knowledgeDocs, planningMode })
      : Promise.resolve([]),
    sandbox.ensureReady(),
  ]);
  return { agentConfig: agentRuntime.config, modelSetup: agentRuntime.modelSetup, subagentDefs };
}

async function finalizeTurnTail(
  deps: RunTaskTurnDeps,
  taskId: string,
  userId: string,
  session: ExecutionSession,
  messages: AppMessage[],
  isAborted: boolean,
  oldAssistantMessage?: AppMessage,
): Promise<void> {
  const log = deps.log;
  const lastMessage = messages[messages.length - 1];
  const aiMessage =
    lastMessage?.role === "assistant" ? (lastMessage as Extract<AppMessage, { role: "assistant" }>) : null;

  const { error, resolvedModelId, streamStartedAt, stepUsages, abortController, compactionDeps, context } = session;
  const memoryService = session.memoryService;

  // Nothing worth persisting — no assistant message, or one that renders nothing
  // (early-abort shell with `parts: []`). Skip the write; still stamp a terminal
  // verdict for an aborted turn so it doesn't linger active (zombie).
  if (!aiMessage || !hasRenderableContent(aiMessage.parts)) {
    log?.warn("assistant.no_content_on_finish", { taskId, hadMessage: Boolean(aiMessage) });
    if (abortController.signal.aborted || isAborted) {
      const shutdownReason = deps.options?.shutdownAbortReason;
      const interrupted = shutdownReason != null && abortController.signal.reason === shutdownReason;
      await deps.taskService
        .markTurnTerminal(taskId, interrupted ? "interrupted" : "aborted")
        .catch((err) => log?.error("task.mark_terminal_failed", { taskId, err }));
    }
    return;
  }

  const subagentExecs = context?.subagentRecords ?? [];
  const wasAborted = abortController.signal.aborted || isAborted;

  // Stamp the terminal verdict. Abort WINS over a stray error: a Stop landing after
  // the model stream started can surface a "user_cancelled" through onError even though
  // the turn already carries a clean `abort` part — persist it as abort, drop the noise.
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

  const shutdownReason = deps.options?.shutdownAbortReason;
  const interrupted = wasAborted && shutdownReason != null && abortController.signal.reason === shutdownReason;

  // Persist + settle — shared post-run tail in core. finalize repos drop the budget
  // repo (server-only telemetry, written in-loop, not at finalize).
  const { roundUsage, lifecycle } = await finalizeTaskTurn(
    {
      taskId,
      userId,
      assistantMessage: aiMessage,
      oldAssistantMessage,
      isAborted: wasAborted,
      abortReason: interrupted ? "shutdown" : "user",
      stepUsages,
      subagentExecs,
      messages,
    },
    {
      taskService: deps.taskService,
      jobQueue: deps.jobQueue,
      memoryService,
      memoryExtractionModel: session.memoryExtractionModel,
      compactionDeps,
      compactionRepos: {
        toolCompactionRepo: deps.context.compactionRepos.toolCompactionRepo,
        snapshotRepo: deps.context.compactionRepos.snapshotRepo,
      },
      log,
    },
  );
  if (interrupted) log?.info("assistant.interrupted", { taskId, messageId: aiMessage.id });

  // Turn-end lifecycle event — priority: aborted > errored > hitl > completed.
  const errored = lifecycle.finishReason === "error";
  const awaiting = lifecycle.awaitingUserInputAt != null;
  const eventKind: TaskTurnEventKind = wasAborted ? "aborted" : errored ? "errored" : awaiting ? "hitl" : "completed";
  deps.lifecycle?.onTaskEvent?.(taskId, userId, {
    kind: eventKind,
    finishReason: lifecycle.finishReason,
    ...(errored && session.error ? { errorMessage: session.error } : {}),
  });

  // Host-owned background side effects (server: credit consume + search-resource index).
  // `priorTokens` = the message's cumulative main tokens BEFORE this round (0 unless this
  // is a HITL resume of an existing assistant message) — the host bills the delta.
  const priorTokens =
    (oldAssistantMessage?.metadata as { totalUsage?: { totalTokens?: number } } | undefined)?.totalUsage?.totalTokens ??
    0;
  deps.lifecycle?.onFinalized?.({
    taskId,
    userId,
    assistantMessage: aiMessage,
    roundUsage,
    priorTokens,
    mainUsage: aggregateUsageByModel(stepUsages),
    subagentExecs,
  });

  log?.info("assistant.persisted", {
    taskId,
    messageId: aiMessage.id,
    steps: stepUsages.length,
    tokens: roundUsage?.totalTokens,
  });
}

/**
 * Start one task turn and return its transport-agnostic UI message stream.
 *
 * Eager on call: acquires the task lock, prepares the sandbox, registers abort
 * handling. Lazy on drain: the agent loop + finalize run inside `createUIMessageStream`'s
 * execute / onEnd callbacks — so lock release + finalize fire correctly however the
 * caller frames the stream, and independently of whether a client is attached.
 */
export async function runTaskTurn(deps: RunTaskTurnDeps, params: RunTaskTurnParams): Promise<ReadableStream> {
  const { taskId, userId, body, scenario } = params;
  const log = deps.log;

  const lockAcquired = await deps.control.taskLock.acquire(taskId);
  if (!lockAcquired) throw AppError.conflict("Task is already being processed");

  let stopExecution: ((endedAt: number) => Promise<void>) | undefined;
  try {
    // 1. Load the task row for model / planning binding + credit check. The inbound
    // message was persisted synchronously in preflight on the request path — NOT here.
    const taskData = await deps.taskService.getTaskForExecution(userId, taskId);
    if (!taskData) throw AppError.notFound("Task not found");
    await deps.policy.checkQuota?.(userId);

    // 2. Load task data (raw message stream; prefix rebuilt by buildTurnInput).
    const { uiMessages, assistantMessageId, oldAssistantMessage } = await deps.taskService.loadTaskData(taskId);

    stopExecution = await deps.lifecycle?.onExecutionStart?.(taskId, userId, assistantMessageId);

    log?.info("stream.starting", { taskId, msgCount: uiMessages.length });

    // 3. Sandbox + shared mutable session.
    const sandbox = createSandbox({ id: taskId });

    // Seed files the user attached THIS turn into the sandbox before the loop, so
    // read_file / shell reach them. Idempotent + best-effort. No staging ⇒ skipped.
    if (deps.context.stagedUploads && "message" in body && Array.isArray(body.message.parts)) {
      await seedUploadsIntoSandbox({
        sandbox,
        uploads: deps.context.stagedUploads,
        userId,
        parts: body.message.parts,
        log,
      });
    }

    const session: ExecutionSession = {
      abortController: deps.control.abortRegistry.create(taskId),
      streamStartedAt: Date.now(),
      stepUsages: [],
    };

    // Cross-process abort relay (server worker). No-op / absent ⇒ in-process only.
    const unsubscribeAbort = deps.control.remoteAbort
      ? deps.control.remoteAbort.subscribe(taskId, () => session.abortController.abort("remote_stop"))
      : () => {};
    // Cover the pre-subscribe window: a Stop pressed after enqueue but before this run
    // installed the subscription set only the durable flag — honor it now.
    if (deps.control.remoteAbort && (await deps.control.remoteAbort.isRequested(taskId))) {
      session.abortController.abort("remote_stop");
    }

    // Model / planning / knowledge are task-bound (captured at create, immutable) —
    // the sole run-time source of truth, never per-message metadata (cache-prefix stability).
    const modelSlug = taskData.modelSlug ?? undefined;
    const modelProvider = taskData.modelProvider ?? undefined;
    const planningMode = taskData.planningMode ?? undefined;
    const knowledgeIds = taskData.knowledgeIds ?? [];

    return createUIMessageStream<AppUIMessage>({
      originalMessages: asUIMessages(uiMessages),
      generateId: () => assistantMessageId,
      execute: async ({ writer }) => {
        // Transient — no client consumer; only signals "stream started". Same reasoning
        // as before: persisting it would materialize an empty assistant bubble.
        writer.write({ type: `data-${DataPartEvent.AGENT_INIT}`, data: {}, transient: true });

        // Kick off MCP connect concurrently with agent setup (needs only userId + taskId).
        // Swallows its own errors → never rejects; awaited at the consumption point.
        const mcpToolsPromise = deps.options?.withMcp
          ? deps.agentConfigService.connectMcpTools(userId, taskId)
          : undefined;

        writer.write({
          type: `data-${DataPartEvent.AGENT_STATE}`,
          data: { text: AgentStateKey.AGENT_BUILDING, type: "general" },
          transient: true,
        });
        // Knowledge scope: documents attached to the task narrow it; none attached means the
        // user's whole visible knowledge base. Its documents gate the subagent (none ⇒ not offered)
        // and are listed in the delegation description so the main agent knows what the base covers.
        const baseKnowledge = deps.capabilities.knowledgeService;
        const taskKnowledge =
          baseKnowledge && knowledgeIds.length > 0
            ? createScopedKnowledgeService(baseKnowledge, knowledgeIds)
            : baseKnowledge;
        const knowledgeDocs = taskKnowledge ? await taskKnowledge.listForAgent(userId) : [];

        const { agentConfig, modelSetup, subagentDefs } = await buildAgentSetup(
          deps,
          userId,
          sandbox,
          modelSlug,
          modelProvider,
          planningMode,
          knowledgeDocs,
          scenario,
        );

        // Memory service (persistent, cross-session; per-user fs-backed store owned internally).
        const memoryService = createUserMemoryService({ userId, log });
        const memoryIndex = await memoryService.loadIndex();

        // Build the context ONCE, now the full per-request tool loadout is known.
        const context = createRuntimeContext({
          taskId,
          userId,
          sandbox,
          writer: toStreamWriter(writer),
          scenario,
          usageSource: "task",
        });
        session.context = context;
        session.memoryService = memoryService;

        const { deliveryService, workbenchService, matchingService, scheduleService } = deps.capabilities;
        const toolServices = {
          memoryService,
          // Task-scoped (attached docs, revision-aware) or the whole visible base — see above.
          knowledgeService: taskKnowledge,
          workbenchService,
          matchingService,
          deliveryService,
          waitAndResume: scheduleService
            ? async (input: { delaySeconds: number; prompt: string }) => {
                const row = await scheduleService.createContinuation({
                  userId,
                  parentTaskId: taskId,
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

        // Title (fire-and-forget, first message only).
        if (uiMessages.length <= 1) {
          const firstText = extractContentForTitle(uiMessages[0]?.parts ?? []);
          if (context.writer) {
            emitTitleWhenReady(deps.titleService.generateTitle(taskId, firstText), taskId, context.writer);
          }
        }

        // Strip team tools — team needs an idle-await-wake stream lifecycle the task's
        // request-response model doesn't have. Gated to chat-execution regardless of tier.
        const toolKeys = agentConfig.toolKeys.filter((k) => k !== TOOL_NAME_TEAM);
        const models = {
          execution: createModel(agentConfig.model.id, modelSetup.executionProviderKey),
          compaction: createModel(modelSetup.compaction.model.id, modelSetup.compaction.providerKey),
          memoryRecall: createModel(MEMORY_RECALL_MODEL_ID, modelSetup.memoryRecallProviderKey),
        };

        context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.CONTEXT_BUILDING, type: "general" });
        // Compaction: buildCompactionDeps shares (config, context) with the in-loop step
        // compactor so the turn-end anchor + in-loop compaction can't drift on model / key.
        session.compactionDeps = buildCompactionDeps(agentConfig, context, models.compaction);
        session.memoryExtractionModel = {
          languageModel: models.compaction,
          modelId: modelSetup.compaction.model.id,
          credentialSource: modelSetup.compaction.credentialSource,
        };

        // MCP tools (optional) — await to connect kicked off before agent setup.
        let mcpTools: Awaited<NonNullable<typeof mcpToolsPromise>>;
        if (mcpToolsPromise) {
          context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.MCP_CONNECTING, type: "general" });
          mcpTools = await mcpToolsPromise;
          const mcpServerNames = await deps.agentConfigService.getMcpServerNames(taskId);
          tryAttachToolDiscovery(
            context,
            mcpTools,
            toolKeys,
            mcpServerNames,
            agentConfig.model.id,
            modelSetup.executionProviderKey,
          );
        }

        // User-explicit skill activation (`/skill-name`) — validate names, produce a
        // directive reminder; failures surface as a reminder block, don't abort the round.
        const injectedMessages = await injectUserSkills({
          messages: sanitizeUserReminders(uiMessages as AppMessage[]),
          context,
          toolKeys,
        });

        // Operator global default preference instructions ("" if unset / absent). User-editable,
        // so they ride a keyed per-step `<task_reminder>` (outside the cached prefix) rather than
        // the constitution — a preference edit never invalidates the system-prompt cache, and the
        // tail placement is followed more reliably. Not folded into buildAgentInstructions below.
        const preferenceInstructions = deps.context.preferenceService
          ? await deps.context.preferenceService.buildInstructions({ userId })
          : "";
        if (preferenceInstructions) context.setReminder("preferences", preferenceInstructions);

        let runResult: Awaited<ReturnType<typeof runAgentLoop>>;
        try {
          runResult = await runAgentLoop({
            context,
            config: { ...agentConfig, toolKeys },
            models,
            input: {
              messages: injectedMessages,
              mcpTools,
              memory: memoryIndex || undefined,
              instructions: buildAgentInstructions(MAIN_INSTRUCTIONS),
            },
            assistantId: assistantMessageId,
            control: { abortSignal: session.abortController.signal },
            compactionRepos: deps.context.compactionRepos,
            toolServices,
          });
        } catch (error) {
          // Setup-phase Stop: instructions / tools build carries the abortSignal; a Stop
          // before the model emitted bytes throws AbortError here. Swallow + return so the
          // stream ends clean (onEnd → finalize decides "aborted" from the signal). Letting
          // it bubble would hit onError, which always writes an error part → red toast.
          if (session.abortController.signal.aborted) return;
          throw error;
        }
        session.stepUsages = runResult.stepUsages;

        context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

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
        const endedAt = Date.now();
        try {
          await finalizeTurnTail(
            deps,
            taskId,
            userId,
            session,
            messages as AppMessage[],
            isAborted,
            oldAssistantMessage,
          );
        } catch (error) {
          log?.error("assistant.persist_failed", { taskId, error });
        } finally {
          await stopExecution?.(endedAt).catch((error) => log?.error("execution.finish_failed", { taskId, error }));
          unsubscribeAbort();
          deps.control.abortRegistry.remove(taskId);
          deps.lifecycle?.onCleanup?.(taskId);
          await deps.control.taskLock.release(taskId);
        }
      },

      onError: (error) => {
        // context-length overflow → friendly message, not a raw stack.
        if (isContextLengthError(error)) {
          const description = describeContextLength(error);
          log?.error("compaction.context_length_exceeded", { taskId, ...description.logContext });
          if (!session.error) session.error = description.userMessage;
          return session.error;
        }
        if (!session.error) {
          log?.error("stream.error", { taskId, err: describeError(error) });
          session.error = formatErrorLine(error);
        }
        return session.error;
      },
    });
  } catch (error) {
    // Setup threw before the stream's onEnd could wire up (which normally releases).
    await stopExecution?.(Date.now()).catch((err) => log?.error("execution.finish_failed", { taskId, error: err }));
    deps.control.abortRegistry.remove(taskId);
    await deps.control.taskLock.release(taskId);
    throw error;
  }
}
