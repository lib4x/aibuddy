/**
 * runAgentTurn — one event-driven agent turn, transport-agnostic.
 *
 * Hosts the steady-state path shared by all stream-driven agent entrypoints
 * (chat-execution today; task-orchestrator and future cron/wake entrypoints
 * later when their custom telemetry needs are reconciled):
 *
 *   1. Build ZapvolContext from injected runtime + sandboxes.
 *   2. Inject baseline + caller-extra reminders.
 *   3. Run a caller hook (onContextReady) for app-specific wiring that
 *      backend doesn't know about — team-wiring (needs the PG database),
 *      session bookkeeping, transient state events, title scheduling, etc.
 *   4. Build the deferred-tool-discovery pool when MCP tools overflow the
 *      context window.
 *   5. Run one agent round via runAgentRound (tool loop + compaction).
 *   6. Merge the agent's UI stream into the caller-supplied writer.
 *
 * The function is intentionally synchronous-in-shape — caller controls
 * everything around it (placeholder creation, finalize, credit / memory
 * extraction, transport-specific broadcast). The "turn" stops when the LLM
 * stops calling tools; the caller is responsible for re-invoking on the
 * next external wake (user message, team event, cron).
 *
 * What it does NOT do:
 *   - Resolve agent config or subagent definitions (caller does this so it
 *     can emit fine-grained telemetry around the resolution).
 *   - Connect MCP servers, build memory index, prepare sandboxes — same
 *     reason: caller often needs to thread per-state transient events
 *     between these steps.
 *   - Persist messages, manage placeholders, finalize state — those are
 *     transport-specific (chat: WS broadcast + DB; task: SSE + DB +
 *     resumable buffer).
 *   - Quota / credit enforcement.
 */

import type { StopCondition, ToolSet, UIMessageStreamWriter } from "ai";

import type { ZapvolMessage } from "@zapvol/common";
import { TOOL_KEY_TO_NAMES } from "@zapvol/common";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { Logger } from "../logger";
import type { KanbanServiceInstance } from "../services/kanban-service";
import { runAgentRound } from "./agent-round";
import { toUIMessageStream } from "./agent-ui-stream";
import type { MessageCompaction } from "./compaction";
import { zapvolContextSchema, type ZapvolContext } from "./context";
import type { ProviderKey } from "./model";
import { createToolDiscovery } from "./tool-discovery";
import type { CompactionCheckpoint, StepUsageData, SubagentDefinition } from "./types";

/** Per-call wait-and-resume closure (matches ZapvolContext.waitAndResume). */
export type ContextWaitAndResume = (input: {
  delaySeconds: number;
  prompt: string;
}) => Promise<{ scheduleId: string; willRunAt: Date }>;

export interface RunAgentTurnParams {
  // ── Identity ──
  /** Conversation / task id used as ZapvolContext.taskId. */
  taskId: string;
  userId: string;
  assistantMessageId: string;

  // ── Resolved agent config ──
  modelId: string;
  maxSteps: number;
  toolKeys: readonly string[];
  stopConditions: StopCondition<ToolSet>[];
  providerKey?: ProviderKey;
  contextWindow: number;
  compactionModelId: string;
  compactionFallbackModelId?: string;

  // ── Tools / prompts ──
  mcpTools?: ToolSet;
  agentInstructions?: string;
  /**
   * Extra reminders to inject before the first step. Used to carry wake
   * reasons (e.g. "team member X completed task Y") into the LLM context
   * for this turn. Not persisted — purely turn-local.
   */
  extraReminders?: string[];

  // ── History ──
  messages: ZapvolMessage[];

  // ── Compaction state (carries from prior round) ──
  compactionMap?: Map<string, MessageCompaction>;
  checkpoint?: CompactionCheckpoint;

  // ── Memory (resolved by caller) ──
  memory?: string;

  // ── ZapvolContext fields (caller owns lifecycle) ──
  sandbox: ISandbox;
  memorySandbox?: ISandbox;
  browserBridge?: BrowserBridge;
  kanbanService?: KanbanServiceInstance;
  waitAndResume?: ContextWaitAndResume;
  subagentDefs: SubagentDefinition[];
  timezone?: string;

  // ── Stream wiring ──
  /**
   * AI SDK UIMessageStreamWriter — supplied by the caller's
   * createUIMessageStream({ execute }). Used to merge the agent's UI stream
   * back into the caller's outgoing wire. The same writer is reused as
   * ZapvolContext.writer so transient events from prepareStep / tools land
   * on the same channel.
   */
  writer: UIMessageStreamWriter<ZapvolMessage>;
  abortSignal: AbortSignal;
  logger: Logger;

  // ── toUIMessageStream metadata ──
  /** Timestamp written into assistant message metadata (latency tracking). */
  createdAt: number;

  // ── Caller hook ──
  /**
   * Called once, immediately after the ZapvolContext is constructed and
   * baseline fields are populated, but BEFORE toolDiscovery / runAgentRound.
   *
   * Use for:
   *  - App-layer wiring (setupTeamForLead, needs PG database)
   *  - Storing the context for cross-callback abort handling
   *  - Emitting transient state / progress events
   *  - Scheduling background work that captures the context (title, etc.)
   *
   * May be sync or async; runAgentTurn awaits it.
   */
  onContextReady?: (context: ZapvolContext) => void | Promise<void>;
}

export interface RunAgentTurnResult {
  context: ZapvolContext;
  stepUsages: StepUsageData[];
  /** See AgentRoundResult.captureCheckpoint — call after the stream fully drains. */
  captureCheckpoint: () => CompactionCheckpoint;
}

export async function runAgentTurn(params: RunAgentTurnParams): Promise<RunAgentTurnResult> {
  // 1. Build context. Schema-defaults handle time/workspace/timezone when caller omits.
  const context = zapvolContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: params.sandbox,
    memorySandbox: params.memorySandbox,
    browserBridge: params.browserBridge,
    kanbanService: params.kanbanService,
    waitAndResume: params.waitAndResume,
    timezone: params.timezone,
    writer: params.writer,
  });

  // 2. Baseline reminder + caller-extra reminders. extraReminders are turn-
  //    local — they don't persist beyond the current runAgentRound call.
  context.addReminder("Never use emojis or special symbols in the output.");
  if (params.extraReminders) {
    for (const r of params.extraReminders) context.addReminder(r);
  }

  // 3. Resolve workspace (env override → sandbox.workspace → schema default).
  //    sandbox.workspace is only meaningful after sandbox.ensureReady(), which
  //    the caller is expected to have awaited before invoking runAgentTurn.
  context.workspace = process.env.SANDBOX_WORKDIR?.trim() || params.sandbox.workspace;
  context.subagentDefs = params.subagentDefs;

  // 4. Caller hook — team wiring, session bookkeeping, telemetry events.
  if (params.onContextReady) {
    await params.onContextReady(context);
  }

  // 5. Tool discovery pool — only when MCP tools risk overflowing the
  //    context window. Decision lives inside createToolDiscovery.
  if (params.mcpTools && Object.keys(params.mcpTools).length > 0) {
    const coreToolNames = params.toolKeys.flatMap((key) => TOOL_KEY_TO_NAMES[key] ?? [key]);
    const pool = createToolDiscovery(params.mcpTools, coreToolNames, params.contextWindow);
    if (pool) context.toolDiscovery = pool;
  }

  // 6. Run one agent round (tool loop + compaction). Returns the agent
  //    stream + checkpoint snapshot accessor.
  const runResult = await runAgentRound({
    context,
    modelId: params.modelId,
    maxSteps: params.maxSteps,
    toolKeys: params.toolKeys,
    stopConditions: params.stopConditions,
    providerKey: params.providerKey,
    mcpTools: params.mcpTools,
    memory: params.memory,
    agentInstructions: params.agentInstructions,
    messages: params.messages,
    assistantMessageId: params.assistantMessageId,
    contextWindow: params.contextWindow,
    compactionModelId: params.compactionModelId,
    compactionFallbackModelId: params.compactionFallbackModelId,
    logger: params.logger,
    compactionMap: params.compactionMap,
    checkpoint: params.checkpoint,
    abortSignal: params.abortSignal,
  });

  // 7. Pipe the agent stream into the caller's writer. Caller is
  //    responsible for consuming the writer's output (broadcasting,
  //    persisting, finalizing) — runAgentTurn only emits.
  params.writer.merge(
    toUIMessageStream(runResult.agentStream, {
      context,
      modelId: params.modelId,
      assistantMessageId: params.assistantMessageId,
      createdAt: params.createdAt,
      messages: params.messages,
    }),
  );

  return {
    context,
    stepUsages: runResult.stepUsages,
    captureCheckpoint: runResult.captureCheckpoint,
  };
}
