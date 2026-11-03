/**
 * runChatTurn — the transport-neutral body of ONE chat/coordinator agent turn.
 *
 * Parallel to `runTaskTurn`, but for a chat conversation (and its optional team
 * coordinator role). It loads conversation history, resolves the agent + team
 * roster, runs the ReAct loop, and returns a `{ stream, finalize }` handle:
 *   - `stream` — the transport-neutral `ReadableStream<UIMessageChunk>`; the host
 *     consumes it and broadcasts frames its own way (server WS room, desktop IPC).
 *   - `finalize()` — call AFTER draining the stream: persists the agent message,
 *     writes the cross-turn anchor, consumes credit + extracts memory (foreground,
 *     like the server path), and flushes deferred team-member launches. Returns the
 *     final `{ parts, status }` for the host to broadcast (`message:done` / error).
 *
 * The `{ stream, finalize }` split (vs. task's finalize-in-onEnd) is deliberate: it
 * preserves chat's ordering — the host emits every frame + `chat:stream:end` BEFORE
 * the message is finalized + broadcast — and chat's error semantics (empty parts).
 *
 * Host-owned (NOT here): placeholder creation + `message:new`/`agent:state`
 * broadcasts, per-frame broadcast, the per-conversation slot / wake / rerun lifecycle.
 * Server-only team wiring is injected via `setupTeamContext`.
 */

import { createUIMessageStream } from "ai";

import {
  AgentStateKey,
  DataPartEvent,
  INTERRUPTED_TOOL_ERROR_TEXT,
  SYSTEM_LEAD_AGENT,
  terminatePendingToolParts,
  TOOL_NAME_TEAM,
  type AppMessage,
  type AppUIMessage,
  type ChatConversation,
  type UserTier,
} from "@aibuddy/common";
import { createModel } from "@aibuddy/ai";
import type { Logger } from "@aibuddy/logger";
import {
  createUserMemoryService,
  extractMemories,
  MEMORY_RECALL_MODEL_ID,
  shouldExtractMemories,
  type MemoryService,
} from "@aibuddy/memory";
import { createSandbox } from "@aibuddy/sandbox";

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
  saveTurnAnchor,
  TEAM_LEAD_OVERLAY,
  toAgentUIMessageStream,
  toStreamWriter,
  tryAttachToolDiscovery,
  type AgentCompactionRepos,
  type RuntimeContext,
  type StepUsageData,
} from "../../agent";
import { seedUploadsIntoSandbox, type StagedUploadStore } from "../../infra/upload-staging";
import type { AgentMemberInfo } from "../../repositories/chat-repository";
import type { ChatService } from "../chat-service";
import type { PreferenceService } from "../preference-service";
import { injectCoordinatorMessages } from "../team/team-mailbox";
import { teamServicesRegistry } from "../team/team-registry";
import type { AgentConfigService } from "./agent-config-service";
import { aggregateUsageByModel, type ModelUsageSlice } from "./billing-usage";
import { attributeMemberDelivery, buildChannelInstructions, buildChatToolKeys } from "./chat-turn-helpers";
import type { TurnCapabilities } from "./turn-capabilities";

export type ChatTurnStatus = "completed" | "cancelled" | "error";

/**
 * Final turn state — the host broadcasts `message:done` from this. Only reached on
 * success / abort; agent-execution errors propagate out of the stream (no `onError`
 * here, matching chat) so the host's own catch owns the error finalize + broadcast.
 */
export interface ChatTurnFinal {
  parts: unknown[];
  status: Exclude<ChatTurnStatus, "error">;
}

/** The handle `runChatTurn` returns: drain `stream`, await `finalize()`, then always call `flushDeferredLaunches()`. */
export interface ChatTurnHandle {
  stream: ReadableStream;
  /** Persist + settle the turn (success / abort). Call AFTER draining `stream`. Not called on a hard stream error. */
  finalize(): Promise<ChatTurnFinal>;
  /**
   * Commit member launches deferred to turn-commit (team_create / team_replan). Call in the
   * host's finally so it runs on BOTH the success and error paths (a team created just before a
   * failure isn't stranded); it self-skips on abort. Idempotent — clears the queue.
   */
  flushDeferredLaunches(): void;
}

export interface RunChatTurnParams {
  userId: string;
  convId: string;
  conversation: ChatConversation;
  targetAgent: AgentMemberInfo;
  /** Placeholder message id the host already created (via `chatService.createAgentMessage`). */
  agentMessageId: string;
  /** Abort controller the host owns (its per-conversation slot / Stop uses it). */
  abortController: AbortController;
  /** Step-local prompt nudges carrying a wake reason (e.g. member delivery); not persisted. */
  extraReminders?: string[];
}

export interface RunChatTurnDeps {
  chatService: ChatService;
  agentConfigService: AgentConfigService;
  /**
   * Tool-capability services forwarded to the agent loop (not called by runChatTurn itself).
   * Shares the {@link TurnCapabilities} contract with `runTaskTurn`; chat leaves `scheduleService`
   * unset — it has no `wait_and_resume`.
   */
  capabilities: TurnCapabilities;
  /** Chat-scoped compaction repos (source_type="chat"); no budget repo (task-only telemetry). */
  compactionRepos: AgentCompactionRepos;
  /** Resolve the user's model tier (server: credit tier; desktop: pro/lite by API-key presence). */
  resolveTier(userId: string): Promise<UserTier>;
  /** Per-conversation / global preference instructions. Absent ⇒ none (desktop). */
  preferenceService?: PreferenceService;
  /** Seed this turn's uploaded files into the sandbox. Absent ⇒ no upload staging (desktop). */
  stagedUploads?: StagedUploadStore;
  /**
   * Mark the runtime context team-enabled (register team services + set context.team).
   * Server passes team-wiring's `setupTeamForLead` bound to its db; absent ⇒ no team.
   */
  setupTeamContext?(context: RuntimeContext, toolKeys: readonly string[], coordinatorAgentId: string): void;
  /** Pre-run credit / quota gate. Absent ⇒ no quota check (desktop). */
  checkQuota?(userId: string): Promise<void>;
  /** Meter this turn's tokens (foreground, flat). Absent ⇒ no credit metering (desktop). */
  consumeCredit?(userId: string, convId: string, agentMessageId: string, totalTokens: number): Promise<void>;
  /**
   * Cost-based metering (foreground) — per-model usage slices. Preferred over
   * `consumeCredit` when present (the host wires exactly one, by billing mode).
   */
  chargeUsage?(userId: string, convId: string, agentMessageId: string, usage: ModelUsageSlice[]): Promise<void>;
  /** Abort reason string that marks a run interrupted (rolling deploy) vs a user Stop. */
  shutdownAbortReason?: string;
  log?: Logger;
}

/** Mutable state shared between the stream body and `finalize()`. */
interface ChatSession {
  context?: RuntimeContext;
  memoryService?: MemoryService;
  stepUsages: StepUsageData[];
  finalParts: unknown[];
}

export async function runChatTurn(deps: RunChatTurnDeps, params: RunChatTurnParams): Promise<ChatTurnHandle> {
  const { userId, convId, conversation, targetAgent, agentMessageId, abortController, extraReminders } = params;
  const log = deps.log;

  // Conversation history (excluding the streaming placeholder). Member deliveries
  // (authorName set) are attributed + flattened to text so the Coordinator reads
  // "who delivered what"; its own / channel-agent messages pass through.
  const history = await deps.chatService.getAgentHistory(convId);
  const agentMessages = history
    .filter((m) => m.id !== agentMessageId)
    .map((m) => ({
      id: m.id,
      role: m.role,
      parts: m.authorName ? attributeMemberDelivery(m.authorName, m.parts) : m.parts,
    })) as AppMessage[];

  // Kick off MCP connect concurrently with the rest of setup.
  const mcpToolsPromise = deps.agentConfigService.connectMcpTools(userId, convId);

  const userTier = await deps.resolveTier(userId);
  // Channels have no per-conversation attachment: the knowledge subagent covers the
  // user's whole visible knowledge base, offered only when it holds a ready document.
  const knowledgeDocs = deps.capabilities.knowledgeService
    ? await deps.capabilities.knowledgeService.listForAgent(userId)
    : [];
  const [agentRuntime, subagentDefs] = await Promise.all([
    deps.agentConfigService.buildAgentRuntime(userId, userTier, targetAgent.modelId ?? undefined),
    deps.agentConfigService.buildSubagentDefs(userId, userTier, { knowledgeDocs }),
  ]);
  const agentConfig = agentRuntime.config;
  const modelSetup = agentRuntime.modelSetup;
  const models = {
    execution: createModel(agentConfig.model.id, modelSetup.executionProviderKey),
    compaction: createModel(modelSetup.compaction.model.id, modelSetup.compaction.providerKey),
    memoryRecall: createModel(MEMORY_RECALL_MODEL_ID, modelSetup.memoryRecallProviderKey),
  };

  const toolKeys = buildChatToolKeys({
    baseToolKeys: agentConfig.toolKeys,
    agentTools: targetAgent.tools,
    agentId: targetAgent.id,
    conversationType: conversation.type,
    hasTeamRuntime: Boolean(deps.setupTeamContext),
  });

  await deps.checkQuota?.(userId);

  const sandbox = createSandbox({ id: convId });
  await sandbox.ensureReady();

  // Seed uploads referenced by the newest user message into the sandbox.
  const lastUserMsg = [...agentMessages].reverse().find((m) => m.role === "user");
  if (deps.stagedUploads && lastUserMsg && Array.isArray(lastUserMsg.parts)) {
    await seedUploadsIntoSandbox({ sandbox, uploads: deps.stagedUploads, userId, parts: lastUserMsg.parts, log });
  }

  const memoryService = createUserMemoryService({ userId, log });
  const memoryIndex = await memoryService.loadIndex();

  const mcpTools = await mcpToolsPromise;
  const mcpServerNames = await deps.agentConfigService.getMcpServerNames(convId);

  // Instruction composition: channel context + (if this is the channel's MAIN agent with
  // the team tool AND a roster) the team-lead overlay. User-editable preferences do NOT go
  // here — they ride a per-step `<task_reminder>` (see setReminder below) so a preference
  // edit never invalidates the cached system prefix, and the tail placement is followed more
  // reliably in a long channel than text diluted in the constitution.
  const channelInstructions = buildChannelInstructions(conversation);
  // Channels are shared: the channel override is the standing contract; direct chats
  // still inherit the operator's global default. Absent preference service ⇒ "".
  const preferenceInstructions = deps.preferenceService
    ? await deps.preferenceService.buildInstructions({
        userId,
        conversationId: convId,
        inheritGlobalDefault: conversation.type !== "channel",
      })
    : "";
  let teamLead = "";
  let channelRoster = "";
  const isMainAgent = targetAgent.id === SYSTEM_LEAD_AGENT.id;
  if (isMainAgent && toolKeys.includes(TOOL_NAME_TEAM)) {
    const roster = (await deps.chatService.getAgentMembers(convId)).filter(
      (a) => a.id !== targetAgent.id && a.id !== conversation.nudgeAgentId,
    );
    if (roster.length > 0) {
      teamLead = TEAM_LEAD_OVERLAY;
      const rosterLines = roster.map((a) => `- ${a.name} (agentType: "${a.slug}")`).join("\n");
      channelRoster = `This channel's members — assign each sub-task to the best-fit member by using its agentType, and use DIFFERENT members for different roles (never route everything to a single generic agent):\n${rosterLines}`;
    }
  }
  const agentInstructions =
    [teamLead, channelRoster, channelInstructions, targetAgent.instructions].filter(Boolean).join("\n\n") || undefined;

  const streamStartedAt = Date.now();
  const session: ChatSession = { stepUsages: [], finalParts: [] };

  const stream = createUIMessageStream<AppUIMessage>({
    generateId: () => agentMessageId,
    execute: async ({ writer }) => {
      const context = createRuntimeContext({
        taskId: convId,
        userId,
        sandbox,
        writer: toStreamWriter(writer),
        usageSource: "chat",
      });
      session.context = context;
      session.memoryService = memoryService;
      const { deliveryService, knowledgeService, workbenchService, matchingService } = deps.capabilities;
      const toolServices = {
        memoryService,
        knowledgeService,
        workbenchService,
        matchingService,
        deliveryService,
        subagentDefs,
      };
      addSetupReminders(context, extraReminders);
      // User preferences ride a keyed per-step reminder (outside the cached prefix), not the
      // constitution: user-editable, small, and better followed near the context tail.
      if (preferenceInstructions) context.setReminder("preferences", preferenceInstructions);
      context.workspace = getSandboxWorkspace(sandbox);

      // Team wiring (server: registers team services + marks context.team). Absent ⇒ no team.
      deps.setupTeamContext?.(context, toolKeys, targetAgent.id);

      tryAttachToolDiscovery(
        context,
        mcpTools,
        toolKeys,
        mcpServerNames,
        agentConfig.model.id,
        modelSetup.executionProviderKey,
      );

      context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_BUILDING, type: "progress" });

      const injectedMessages = await injectUserSkills({
        messages: sanitizeUserReminders(agentMessages),
        context,
        toolKeys,
      });

      const runResult = await runAgentLoop({
        context,
        config: { ...agentConfig, toolKeys },
        models,
        input: {
          messages: injectedMessages,
          mcpTools,
          // Base = MAIN (this agent / channel lead is a capable doer); the team-lead posture rides
          // in agentInstructions (TEAM_LEAD_OVERLAY), not a separate base.
          instructions: buildAgentInstructions(MAIN_INSTRUCTIONS, agentInstructions),
          memory: memoryIndex || undefined,
        },
        assistantId: agentMessageId,
        control: {
          abortSignal: abortController.signal,
          beforeStep: async () => {
            if (context.team && teamServicesRegistry.has()) {
              await injectCoordinatorMessages(context, teamServicesRegistry.get().coordinator);
            }
          },
        },
        toolServices,
        // Persist compaction keyed by convId so a long channel reuses its rolling summary.
        compactionRepos: deps.compactionRepos,
      });

      context.writeTransient(DataPartEvent.AGENT_STATE, { text: AgentStateKey.AGENT_RUNNING, type: "progress" });

      writer.merge(
        toAgentUIMessageStream(runResult.agentStream, {
          context,
          modelId: agentConfig.model.id,
          assistantMessageId: agentMessageId,
          createdAt: streamStartedAt,
          messages: agentMessages,
        }),
      );

      session.stepUsages = runResult.stepUsages;
    },
    onEnd: ({ messages }) => {
      const lastAssistant = messages.findLast((m) => m.role === "assistant");
      session.finalParts = (lastAssistant?.parts ?? []) as unknown[];
    },
    // No onError (matches chat): agent-execution errors propagate out of the stream so
    // the host's reader-loop catch owns the error finalize (empty parts) + error broadcast.
  });

  async function finalize(): Promise<ChatTurnFinal> {
    const aborted = abortController.signal.aborted;
    if (aborted && abortController.signal.reason === deps.shutdownAbortReason) {
      log?.info("chat.interrupted", { convId, agentMessageId });
    }

    // Abort keeps the partial parts but terminates any orphan in-flight tool part;
    // success keeps them as-is. (Errors never reach here — they threw out of the stream.)
    const status: Exclude<ChatTurnStatus, "error"> = aborted ? "cancelled" : "completed";
    const doneParts = aborted
      ? terminatePendingToolParts(session.finalParts, INTERRUPTED_TOOL_ERROR_TEXT)
      : session.finalParts;

    await deps.chatService
      .finalizeAgentMessage(agentMessageId, convId, targetAgent.id, doneParts, status)
      .catch((err) => log?.error("agent_message.finalize_failed", { convId, error: err }));

    // Cross-turn real-usage anchor (background; never fatal). Message already persisted.
    const leadContext = session.context;
    if (leadContext) {
      await saveTurnAnchor({
        ctx: { assistantId: agentMessageId, finalUsage: session.stepUsages.at(-1)?.usage },
        deps: buildCompactionDeps(agentConfig, leadContext, models.compaction),
        repos: deps.compactionRepos,
      }).catch((err) => log?.error("compaction.finalize_turn_failed", { convId, err }));
    }

    // Credit + memory — foreground (fire-and-forget). Cost-based when the host wired
    // `chargeUsage` (per-model), else the legacy flat `consumeCredit`. Chat mints a fresh
    // agentMessageId per turn (incl. HITL resume), so each turn bills once — no per-round key.
    if (deps.chargeUsage) {
      void deps
        .chargeUsage(userId, convId, agentMessageId, aggregateUsageByModel(session.stepUsages))
        .catch((err) => log?.error("credit.charge_failed", { convId, error: err }));
    } else if (deps.consumeCredit) {
      const totalTokens = session.stepUsages.reduce((sum, s) => sum + (s.usage.totalTokens ?? 0), 0);
      if (totalTokens > 0) {
        void deps
          .consumeCredit(userId, convId, agentMessageId, totalTokens)
          .catch((err) => log?.error("credit.consume_failed", { convId, error: err }));
      }
    }
    // 先过廉价门控:无耐久用户信息的轮次(查天气/查资料等)不抽取,避免每轮空跑。
    if (session.memoryService && shouldExtractMemories(agentMessages)) {
      void extractMemories({
        messages: agentMessages,
        memoryService: session.memoryService,
        model: models.compaction,
        log,
      });
    }

    log?.info("chat.execution_completed", { convId, agentMessageId, steps: session.stepUsages.length, status });
    return { parts: doneParts, status };
  }

  // Commit member launches deferred to turn-commit. Host calls this in its finally so it
  // fires on success AND error (a team created just before a failure isn't stranded);
  // self-skips on abort (a stopped run shouldn't launch the members it was about to).
  function flushDeferredLaunches(): void {
    if (abortController.signal.aborted) return;
    const team = session.context?.team;
    if (!team?.deferredActions?.length) return;
    const launches = team.deferredActions;
    team.deferredActions = [];
    log?.info("team.launch.flush", { convId, count: launches.length });
    for (const launch of launches) {
      try {
        launch();
      } catch (err) {
        log?.error("team.launch.flush_failed", { convId, error: err });
      }
    }
  }

  return { stream, finalize, flushDeferredLaunches };
}
