/**
 * Chat execution service — handles AI agent streaming for chat conversations.
 *
 * Unlike task-execution-service (SSE response), this service broadcasts
 * agent output via WebSocket rooms. Flow:
 *
 * 1. Persist user message
 * 2. Resolve target agent from conversation members
 * 3. Create streaming agent message placeholder
 * 4. Run agent → broadcast text deltas via WS room (using agentResult.textStream)
 * 5. Finalize agent message (parts + status)
 */

import { randomUUID } from "node:crypto";

import { AgentStateKey, findSystemAgent, SYSTEM_LEAD_AGENT, type ChatConversation } from "@aibuddy/common";
import {
  AppError,
  chunksToJson,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createChatService,
  createCreditService,
  createDeliveryService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createProactiveControlService,
  jsonToChunks,
  runChatTurn,
  teamServicesRegistry,
  type AgentMemberInfo,
  type ChatTurnHandle,
  type ChatWakeAction,
  type ChatWakeResult,
  type NudgeScheduler,
  type RunChatTurnDeps,
} from "@aibuddy/core";
import { describeContextLength, isContextLengthError } from "@aibuddy/errors";
import { createKnowledgeService } from "@aibuddy/knowledge";
import { createMatchingService, createWorkbenchService } from "@aibuddy/workbench";

import { SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { BILLING_MODE, CREDIT_VALUE } from "@/lib/billing-config";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { createR2Client } from "@/lib/r2";
import { getWakeLocker } from "@/lib/wake-lock";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { stagedUploads } from "@/infra/upload-staging";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createChatWakeActionRepository } from "@/repositories/chat-wake-action-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createDeliveryRepository } from "@/repositories/delivery-repository";
import { createKnowledgeRepository } from "@/repositories/knowledge-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createProactiveControlRepository } from "@/repositories/proactive-control-repository";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";
import { createCompactionToolRepository } from "@/repositories/task-tool-compaction-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { createBillingService } from "@/services/billing-service";
import { setupTeamForLead } from "@/services/team-wiring";

const log = createLogger("chat-execution");

/**
 * Active agent streams per conversation — the concurrency gate (one running
 * agent per conversation). Stop aborts the holder; its slot stays occupied until
 * finalization and lock release, so a following turn cannot race its writes.
 */
const activeStreams = new Map<string, AbortController>();

/**
 * In-flight run completions — each run's `settled` promise, resolved in its
 * `finally`. Kept SEPARATE from `activeStreams` (the concurrency gate) so that
 * graceful shutdown can await a run winding down + persisting even after a user
 * Stop already freed the gate. `shutdown()` awaits every entry here.
 */
const inFlight = new Set<Promise<void>>();

/**
 * Wakes that arrived while a conversation was already running an agent (the
 * `wake()` fast-path). Instead of dropping them — which could strand a team that
 * quiesced during the Coordinator's own turn, since the delivery wake fires on a
 * single `task_completed` and is never re-evaluated — we record the latest here
 * and re-fire it in `runChatAgent`'s finally once the slot frees. Latest-wins per
 * conversation: the woken turn re-reads live team state, so only the freshest
 * nudge matters. Self-terminating: only set on a busy-drop, so the re-fired turn
 * won't re-arm unless a genuinely new event calls `wake()` again.
 */
const pendingWakes = new Map<string, { userId: string; agentId: string; reminder: string }>();

/**
 * User sends that arrived while a conversation was already running an agent. The
 * channel composer never locks (mid-flight injection is a feature), so a follow-up
 * message must not be dropped or error out — its message is already persisted to
 * history, so we record a single pending re-run here and fire it once the slot
 * frees. The follow-up turn re-reads history, so several mid-flight sends coalesce
 * into ONE turn that answers them all (latest targetAgentId wins). Distinct from
 * `pendingWakes` (external event nudges): this is "the user spoke, answer them".
 */
const pendingReruns = new Map<string, { userId: string; targetAgentId?: string }>();

export interface ChatOrchestratorDeps {
  /** When set, every non-nudge write rearms the channel's idle countdown. */
  nudgeScheduler: NudgeScheduler | null;
}

/**
 * Chat orchestration service — drives AI agent turns for chat conversations and
 * broadcasts their output over WebSocket rooms (vs. task-orchestrator's SSE). Owns
 * the per-conversation concurrency slot, the wake / rerun lifecycle, stream resume
 * after reconnect, abort, transcript clearing, and graceful shutdown drain. One
 * instance per server, shared across routes.
 */
export interface ChatOrchestrator {
  /** Durable wake: busy is retryable; completion reports the actual turn outcome. */
  executeWake(action: ChatWakeAction, token: string, signal: AbortSignal): Promise<ChatWakeResult>;
  /**
   * Execute an agent response in a chat conversation.
   * Broadcasts via WS room instead of returning a Response.
   */
  execute(
    userId: string,
    convId: string,
    content: string,
    targetAgentId?: string,
    files?: Array<{ path: string; filename?: string; mediaType?: string }>,
  ): Promise<void>;

  /**
   * Submit a structured tool output for a pending HITL tool call (e.g.
   * `ask_user_question` form submission). Resolves M1's tool part in DB,
   * broadcasts `message:updated`, then runs a fresh agent round (M2) so
   * the agent sees the now-resolved tool call and continues.
   */
  submitToolOutput(
    userId: string,
    convId: string,
    messageId: string,
    toolCallId: string,
    output: unknown,
  ): Promise<void>;

  /**
   * Wake an agent in a conversation in response to an external event
   * (team member progress, scheduled cron, future external webhook).
   * The agent runs a fresh turn seeing the wake reason as a step-local
   * reminder; the reason is NOT persisted to conversation history.
   *
   * Legacy event-bus path: a local busy conversation retains the latest wake in
   * memory. Durable proactive actions use executeWake and a persisted action row.
   *
   * Errors are swallowed (logged only) because wake callers are
   * fire-and-forget (event-bus subscribers / cron tickers) — they have
   * nowhere to report execution failures.
   */
  wake(userId: string, convId: string, agentId: string, reminder: string): Promise<void>;

  /**
   * Replay a still-buffered agent message's chunks to one reconnecting
   * connection (point-to-point). Reads the same Redis stream the live room
   * broadcast tee'd into via `save`. No-op when the buffer is absent or the
   * message already finished — the client refetches finalized history instead.
   *
   * NOTE: this replays from the start. Combining it with the room's live
   * broadcast (which `useWsRoom` rejoins on reconnect) would double-deliver the
   * post-reconnect tail; the client-side reconnect wiring that avoids the
   * overlap needs the per-chunk cursor (Phase 3). Backend capability lands here.
   */
  resumeChatStream(connectionId: string, userId: string, convId: string, messageId: string): Promise<void>;

  /**
   * Abort an active agent stream in a conversation.
   */
  abort(userId: string, convId: string): Promise<void>;

  /**
   * Clear a conversation's transcript — delete every message + its compaction
   * state, keeping the conversation, members, and settings. Distinct from
   * `remove` (delete channel). Broadcasts `chat:cleared` so every viewer drops
   * its live state + refetches the now-empty history.
   */
  clearConversation(userId: string, convId: string): Promise<void>;

  /**
   * Graceful shutdown — abort every in-flight chat/team-lead/wake turn and
   * await each one winding down + persisting its partial message. Awaits
   * `inFlight` (not `activeStreams`) so a run a user Stop'd moments earlier —
   * already off the gate but still finalizing — is drained too. Called from the
   * server's SIGTERM handler; bounded by the process hard-exit timer.
   */
  shutdown(reason: string, timeoutMs?: number): Promise<void>;
}

export function createChatOrchestrator(deps: ChatOrchestratorDeps = { nudgeScheduler: null }): ChatOrchestrator {
  let shuttingDown = false;
  const chatService = createChatService(createChatRepository(db), { nudgeScheduler: deps.nudgeScheduler });
  const preferenceService = createPreferenceService(createPreferenceRepository(db));
  const creditService = createCreditService(createCreditRepository(db));
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const knowledgeService = createKnowledgeService(createKnowledgeRepository(db));
  const workbenchService = createWorkbenchService(createWorkbenchRepository(db));
  const matchingService = createMatchingService({
    candidates: createCandidateRepository(db),
    jobs: createJobRepository(db),
    matches: createJobMatchRepository(db),
  });
  const deliveryService = createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client()));
  const modelService = createModelService(createModelRepository(db), apiKeyService);
  const billingService = createBillingService({ credit: creditService, modelService, creditValue: CREDIT_VALUE });
  const mcpService = createMcpService(createMcpRepository(db), createServerOAuthTokenRefresher(), injectCredentials);
  const agentService = createAgentService(createAgentRepository(db));
  // Compaction persistence for chat turns — snapshots keyed by (source_type="chat",
  // source_id=convId), so a long channel reuses its rolling summary across turns
  // instead of re-summarizing the whole history every turn. Same PG store as task
  // compaction, discriminated by source_type (no FK). Budget-snapshot persistence
  // (taskBudgetRepo, task-scoped) is intentionally omitted — the budget policy still
  // runs in-loop; only its admin telemetry is task-only.
  const chatCompactionRepos = {
    snapshotRepo: createCompactionSnapshotRepository(db, "chat"),
    toolCompactionRepo: createCompactionToolRepository(db, "chat"),
  };
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
  );

  // Deps for core's runChatTurn — the transport-neutral chat/coordinator turn body.
  // Server injects its PG-backed services + team wiring; the host below owns transport
  // (WS broadcast + Redis resume buffer) and the slot / wake / rerun lifecycle.
  const chatTurnDeps: RunChatTurnDeps = {
    chatService,
    agentConfigService,
    // Tool-capability services (chat has no wait_and_resume ⇒ no scheduleService).
    capabilities: { deliveryService, knowledgeService, workbenchService, matchingService },
    compactionRepos: chatCompactionRepos,
    resolveTier: (userId) => creditService.getUserTier(userId),
    preferenceService,
    stagedUploads,
    setupTeamContext: (ctx, toolKeys, coordinatorAgentId) => setupTeamForLead(ctx, toolKeys, db, coordinatorAgentId),
    checkQuota: (userId) => creditService.assertQuota(userId),
    // Metering — cost-based (per-model) when BILLING_MODE=cost, else legacy flat. The host
    // wires exactly one hook; run-chat-turn prefers chargeUsage when present.
    ...(BILLING_MODE === "cost"
      ? {
          chargeUsage: async (userId, convId, agentMessageId, usage) => {
            await billingService.chargeUsage(userId, convId, agentMessageId, usage, "chat");
          },
        }
      : {
          consumeCredit: async (userId, convId, agentMessageId, totalTokens) => {
            await creditService.consume(userId, convId, agentMessageId, totalTokens, undefined, "chat");
          },
        }),
    shutdownAbortReason: SHUTDOWN_ABORT_REASON,
    log,
  };

  /**
   * Run one agent round for a chat conversation: create the placeholder
   * message, resolve agent setup (config / subagents / MCP tools), pipe
   * UIMessageChunks to the room, finalize on completion or error.
   *
   * Shared by `execute` (user-message-triggered) and `submitToolOutput`
   * (HITL-resolution-triggered) — both need the same agent runtime, the
   * only difference upstream is whether a new user message is persisted.
   *
   * Concurrency: takes ownership of `activeStreams[convId]` for
   * the duration of the run; reused by `abort()` to interrupt.
   */
  async function runChatAgent(args: {
    userId: string;
    convId: string;
    conversation: ChatConversation;
    targetAgent: AgentMemberInfo;
    /**
     * Extra reminders injected into the first prepareStep — used to carry
     * a wake reason (e.g. "team member X completed task Y") into the LLM's
     * context for this turn. Reminders are NOT persisted to conversation
     * history; they are step-local prompt nudges that disappear after the
     * turn ends.
     */
    extraReminders?: string[];
    wakeLease?: { actionId: string; token: string; signal: AbortSignal };
  }): Promise<"busy" | "completed" | "cancelled"> {
    const { userId, convId, conversation, targetAgent, extraReminders } = args;

    if (shuttingDown || activeStreams.has(convId)) {
      return "busy";
    }
    const lockHandle = await getWakeLocker().acquire(`conv:${convId}`);
    if (!lockHandle) return "busy";
    if (shuttingDown) {
      await lockHandle.release();
      return "busy";
    }
    const abortController = new AbortController();
    const wakeLease = args.wakeLease;
    const runChatService = wakeLease
      ? createChatService(createChatRepository(db, { actionId: wakeLease.actionId, token: wakeLease.token }))
      : chatService;
    const onAbort = () => abortController.abort(wakeLease?.signal.reason);
    wakeLease?.signal.addEventListener("abort", onAbort, { once: true });
    if (wakeLease?.signal.aborted) onAbort();
    let extending: Promise<void> | undefined;
    const lockHeartbeat = setInterval(() => {
      if (extending) return;
      extending = lockHandle
        .extend()
        .then((owned) => {
          if (!owned) abortController.abort("conversation_lock_lost");
        })
        .catch(() => abortController.abort("conversation_lock_lost"))
        .finally(() => {
          extending = undefined;
        });
    }, 30_000);
    const { promise: settled, resolve: markSettled } = Promise.withResolvers<void>();
    activeStreams.set(convId, abortController);
    inFlight.add(settled);

    let agentMessageId: string | undefined;
    let agentSenderId: string | undefined;
    // Handle from core's runChatTurn — hoisted so the finally can flush deferred member
    // launches (team_create / team_replan) on both the success and error paths.
    let chatTurn: ChatTurnHandle | undefined;

    try {
      // Create agent message placeholder + broadcast streaming start
      agentSenderId = targetAgent.id;
      abortController.signal.throwIfAborted();
      const createdAgent = wakeLease
        ? await createChatWakeActionRepository(db).start(wakeLease.actionId, wakeLease.token)
        : await chatService.createAgentMessage(convId, targetAgent.id);
      if (!createdAgent) throw AppError.forbidden("Wake target, source message or owner access changed");
      agentMessageId = createdAgent.id;

      wsHub.broadcast(convId, {
        type: "message:new",
        conversationId: convId,
        message: {
          id: agentMessageId,
          senderType: "agent",
          senderId: targetAgent.id,
          parts: [],
          status: "streaming",
          // DB-assigned createdAt (not `new Date()`) so this sorts on the same clock
          // as the user message's createdAt — otherwise clock skew reorders them.
          createdAt: createdAgent.createdAt,
        },
      });

      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.AGENT_BUILDING,
      });

      // Delegate the turn body to core's runChatTurn — history + team roster + agent
      // loop + the finalize tail (persist + anchor + credit + memory) all live there.
      // The server host owns only what's below: the transport (WS frames + Redis resume
      // buffer) and the slot / wake / rerun lifecycle in the finally.
      chatTurn = await runChatTurn(
        { ...chatTurnDeps, chatService: runChatService },
        {
          userId,
          convId,
          conversation,
          targetAgent,
          agentMessageId,
          abortController,
          extraReminders,
        },
      );

      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.GENERATING,
      });

      // Tee the agent chunk stream: one branch drives the live room broadcast
      // (error propagation / abort handling all keyed off this reader), the other is
      // buffered to Redis so a reconnecting client can replay this message via
      // `resumeChatStream`. The buffer drain is client-independent, so the agent still
      // completes on disconnect.
      let liveStream = chatTurn.stream;
      const streamBuffer = getStreamBuffer();
      if (streamBuffer) {
        const [live, forStore] = chatTurn.stream.tee();
        liveStream = live;
        void streamBuffer.save(agentMessageId, () => chunksToJson(forStore));
      }

      const reader = liveStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          wsHub.broadcast(convId, {
            type: "chat:stream:frame",
            conversationId: convId,
            messageId: agentMessageId,
            frame: value,
          });
        }
        wsHub.broadcast(convId, {
          type: "chat:stream:end",
          conversationId: convId,
          messageId: agentMessageId,
        });
      } finally {
        reader.releaseLock();
      }

      // Stream fully drained → finalize (persist + settle) and broadcast the terminal
      // state. Graceful abort reaches here (done); a hard agent error rejects the reader
      // and jumps to catch (which finalizes empty parts). Deferred member launches are
      // flushed in the finally so they fire on BOTH paths.
      const { parts: doneParts, status: doneStatus } = await chatTurn.finalize();

      wsHub.broadcast(convId, {
        type: "message:done",
        conversationId: convId,
        messageId: agentMessageId,
        parts: doneParts,
        status: doneStatus,
      });
      return doneStatus;
    } catch (error) {
      const isAborted = abortController.signal.aborted;
      const status = isAborted ? "cancelled" : "error";

      const description = isContextLengthError(error) ? describeContextLength(error) : null;
      if (description) {
        log.error("compaction.context_length_exceeded", { convId, status, ...description.logContext });
      } else {
        log.error("chat.execution_failed", { convId, status, error });
      }

      if (agentMessageId) {
        await runChatService
          .finalizeAgentMessage(agentMessageId, convId, agentSenderId ?? "", [], status)
          .catch((err) => {
            log.error("agent_message.finalize_on_error_failed", { convId, error: err });
          });

        wsHub.broadcast(convId, {
          type: "message:done",
          conversationId: convId,
          messageId: agentMessageId,
          parts: [],
          status,
        });
      }

      if (!isAborted) {
        if (agentMessageId) {
          wsHub.broadcast(convId, {
            type: "chat:stream:error",
            conversationId: convId,
            messageId: agentMessageId,
            code: description ? description.code : "EXECUTION_ERROR",
            message: description
              ? description.userMessage
              : error instanceof Error
                ? error.message
                : "Agent execution failed",
          });
        }
        wsHub.broadcast(convId, {
          type: "error",
          code: description ? description.code : "EXECUTION_ERROR",
          message: description
            ? description.userMessage
            : error instanceof Error
              ? error.message
              : "Agent execution failed",
          conversationId: convId,
        });

        throw error;
      }
      return "cancelled";
    } finally {
      // Commit deferred member launches now the Coordinator turn is over — runs on
      // success AND error (a team created just before a failure isn't stranded), self-
      // skips on abort. Undefined when runChatTurn threw during setup (no team created).
      chatTurn?.flushDeferredLaunches();
      clearInterval(lockHeartbeat);
      await extending;
      wakeLease?.signal.removeEventListener("abort", onAbort);
      await lockHandle.release();
      if (activeStreams.get(convId) === abortController) activeStreams.delete(convId);
      markSettled();
      inFlight.delete(settled);

      // Re-fire any wake that arrived while this turn held the slot (e.g. the
      // team quiesced mid-turn and its delivery wake was deferred). The slot is
      // now free, so wake()'s fast-path won't bounce it. Fire-and-forget.
      const pending = pendingWakes.get(convId);
      if (pending) {
        pendingWakes.delete(convId);
        void service.wake(pending.userId, convId, pending.agentId, pending.reminder);
      }

      // Answer any user follow-up that arrived while this turn held the slot. The
      // message is already in history, so a fresh turn reads + responds to it.
      // runResponse re-checks the slot, so it re-defers if a wake grabbed it first.
      const rerun = pendingReruns.get(convId);
      if (rerun) {
        pendingReruns.delete(convId);
        void runResponse(rerun.userId, convId, rerun.targetAgentId).catch((err) =>
          log.error("chat.rerun_failed", { convId, error: err }),
        );
      }
    }
  }

  /**
   * Resolve a conversation's responder and run its turn. Busy-guarded: when the
   * agent slot is occupied, coalesce into a single pending re-run (fired by the
   * holding turn's finally) instead of throwing — a mid-flight user send must
   * never error out or interrupt the running stream. Resolution rules:
   *   - explicit targetAgentId → that member (404 if not a member).
   *   - channel, no @-mention → the code-defined built-in lead (aibuddy). It is
   *     NOT a DB member; it answers directly and marshals the channel's specialist
   *     members as team lead (TEAM_LEAD_OVERLAY injection in runChatAgent).
   *   - direct/group with a bound agent → that agent.
   *   - else → first non-nudge agent member.
   */
  async function runResponse(userId: string, convId: string, targetAgentId?: string): Promise<void> {
    if (activeStreams.has(convId)) {
      pendingReruns.set(convId, { userId, targetAgentId });
      log.debug("chat.response_deferred_active", { convId, targetAgentId });
      return;
    }

    const conversation = await chatService.get(userId, convId);
    const agents = await chatService.getAgentMembers(convId);
    let targetAgent: (typeof agents)[number];
    if (targetAgentId) {
      const mentioned = agents.find((a) => a.id === targetAgentId);
      if (!mentioned) {
        throw AppError.notFound("Mentioned agent is not a member of this conversation");
      }
      targetAgent = mentioned;
    } else if (conversation.type === "channel") {
      targetAgent = SYSTEM_LEAD_AGENT;
    } else if (conversation.defaultAgentId) {
      const bound = agents.find((a) => a.id === conversation.defaultAgentId);
      if (!bound) {
        throw AppError.notFound("Default agent is no longer a member of this conversation");
      }
      targetAgent = bound;
    } else {
      const first = agents.find((a) => a.id !== conversation.nudgeAgentId);
      if (!first) {
        throw AppError.notFound("No agent found in this conversation");
      }
      targetAgent = first;
    }

    if ((await runChatAgent({ userId, convId, conversation, targetAgent })) === "busy") {
      throw AppError.conflict("Agent is already responding in this conversation");
    }
  }

  /**
   * Best-effort teardown of an active team spawned in this conversation. Team
   * members run as SEPARATE streams not covered by aborting the lead's chat turn,
   * so both Stop (abort) and Clear must dissolve the team explicitly or its work
   * is orphaned (running members writing into a halted / wiped conversation).
   * Swallows its own errors — a leftover team is caught by the reaper / a retry.
   */
  async function dissolveActiveTeam(convId: string, logKind: string): Promise<void> {
    try {
      if (!teamServicesRegistry.has()) return;
      const { coordinator, execution } = teamServicesRegistry.get();
      const team = await coordinator.getTeamByTaskId(convId);
      if (team && team.status === "active") {
        await execution.teardownTeam(team.id);
        log.info(logKind, { convId, teamId: team.id });
      }
    } catch (err) {
      log.error("chat.team_halt_failed", { convId, error: err });
    }
  }

  const service: ChatOrchestrator = {
    async executeWake(action, token, signal): Promise<ChatWakeResult> {
      if (activeStreams.has(action.conversationId)) return { kind: "busy" };
      const conversation = await chatService.get(action.userId, action.conversationId);
      const agents = await chatService.getAgentMembers(action.conversationId);
      const targetAgent = agents.find((agent) => agent.id === action.agentId) ?? findSystemAgent(action.agentId);
      if (!targetAgent) throw AppError.notFound("Wake agent is no longer a conversation member");
      const status = await runChatAgent({
        userId: action.userId,
        convId: action.conversationId,
        conversation,
        targetAgent,
        extraReminders: [action.reminder],
        wakeLease: { actionId: action.id, token, signal },
      });
      return status === "busy" ? { kind: "busy" } : { kind: "finished", status };
    },
    async execute(
      userId: string,
      convId: string,
      content: string,
      targetAgentId?: string,
      files?: Array<{ path: string; filename?: string; mediaType?: string }>,
    ): Promise<void> {
      // 1. Verify access (throws if the user isn't a member). Resolution + the
      //    conversation re-fetch happen in runResponse.
      await chatService.get(userId, convId);

      // 2. Persist user message + broadcast (always, even when no agent will respond)
      const userMessage = await chatService.sendMessage(userId, convId, content, files);
      wsHub.broadcast(convId, {
        type: "message:new",
        conversationId: convId,
        message: {
          id: userMessage.id,
          senderType: "user",
          senderId: userId,
          parts: userMessage.parts,
          status: "completed",
          createdAt: userMessage.createdAt,
        },
      });

      // 2b. Team-channel soft-inject: when a specific member is @-mentioned and
      // this conversation has an active team hosting that agent, deliver the
      // message into that member's mailbox (waking it if idle) instead of
      // spawning a fresh chat-path turn. The member folds it into its ongoing
      // work at its next step — the "mid-flight input" default (no interrupt).
      // Falls through to the normal resolution below when there's no matching
      // running member.
      if (targetAgentId && teamServicesRegistry.has()) {
        const { coordinator } = teamServicesRegistry.get();
        const team = await coordinator.getTeamByTaskId(convId);
        if (team && team.status === "active") {
          const mentioned = (await chatService.getAgentMembers(convId)).find((a) => a.id === targetAgentId);
          if (mentioned) {
            const members = await coordinator.listMembers(team.id);
            const member = members.find((m) => m.role !== "coordinator" && m.agentType === mentioned.slug);
            if (member) {
              try {
                await coordinator.sendMessage(team.id, "Operator", { to: member.id, content });
                log.info("chat.soft_inject", { convId, teamId: team.id, memberId: member.id });
                return;
              } catch (err) {
                // Team dissolved between the active-check and delivery (a
                // concurrent Stop) — fall through to normal resolution below
                // instead of surfacing an execution error to the user.
                log.warn("chat.soft_inject_failed", { convId, teamId: team.id, error: err });
              }
            }
          }
        }
      }

      // 3. Resolve the responder + run. `runResponse` is busy-guarded: if the
      //    agent already holds this conversation's slot, the just-persisted user
      //    message is queued as a pending re-run (NOT an error) and answered when
      //    the current turn frees — the channel composer never locks.
      await runResponse(userId, convId, targetAgentId);
    },

    async submitToolOutput(
      userId: string,
      convId: string,
      messageId: string,
      toolCallId: string,
      output: unknown,
    ): Promise<void> {
      // Apply the tool output (assertAccess + atomic state transition).
      // Returns the agent that issued the tool call — used to pick the
      // same agent for the continuation run.
      const { message, agentId } = await chatService.applyToolOutput(userId, convId, messageId, toolCallId, output);

      // Broadcast in-place edit so all room members see the tool transition
      // from "input-available" to "output-available" without restreaming M1.
      wsHub.broadcast(convId, {
        type: "message:updated",
        conversationId: convId,
        messageId,
        parts: message.parts,
      });

      // Re-fetch conversation for channel instructions (applyToolOutput already verified access)
      const conversation = await chatService.get(userId, convId);
      if (!conversation) throw AppError.notFound("Conversation not found");

      // The continuation agent is the one who issued the tool call. Fall back to a
      // code-defined system agent (the built-in lead / nudge) — it issues tool
      // calls in channels but is not a DB member, so getAgentMembers won't list it.
      const agents = await chatService.getAgentMembers(convId);
      const targetAgent = agents.find((a) => a.id === agentId) ?? findSystemAgent(agentId);
      if (!targetAgent) {
        throw AppError.notFound("Agent that issued the tool call is no longer available in this conversation");
      }

      if ((await runChatAgent({ userId, convId, conversation, targetAgent })) === "busy") {
        throw AppError.conflict("Agent is already responding in this conversation");
      }
    },

    async wake(userId: string, convId: string, agentId: string, reminder: string): Promise<void> {
      // 进程内 fast-path：本节点已经在跑同一 conv 的 agent 就直接 skip，避免一次
      // Redis 往返。`activeStreams` 是进程内 Map，单节点命中率最高的就是这条。
      if (activeStreams.has(convId)) {
        // Busy in THIS process — don't drop the wake: record it so the running
        // turn's finally re-fires it once the slot frees (prevents a quiesce /
        // delivery wake that lands mid-Coordinator-turn from being lost forever).
        log.debug("chat.wake_deferred_active", { convId, agentId });
        pendingWakes.set(convId, { userId, agentId, reminder });
        return;
      }

      try {
        const conversation = await chatService.get(userId, convId);
        // Fall back to a code-defined system agent — the team coordinator/lead is
        // the built-in aibuddy (SYSTEM_LEAD_AGENT), which is NOT a DB member, so
        // getAgentMembers won't list it. Without this, member-progress wakes for a
        // code-defined lead silently no-op and team coordination stalls.
        const agents = await chatService.getAgentMembers(convId);
        const targetAgent = agents.find((a) => a.id === agentId) ?? findSystemAgent(agentId);
        if (!targetAgent) {
          log.warn("chat.wake_agent_not_member", { convId, agentId });
          return;
        }

        log.info("chat.woken", { convId, agentId });

        await runChatAgent({
          userId,
          convId,
          conversation,
          targetAgent,
          extraReminders: [reminder],
        });
      } catch (err) {
        log.error("chat.wake_failed", { convId, agentId, error: err });
      }
    },

    /**
     * Replay a still-buffered agent message's chunks to one reconnecting
     * connection (point-to-point). Reads the same Redis stream the live room
     * broadcast tee'd into via `save`. No-op when the buffer is absent or the
     * message already finished — the client refetches finalized history instead.
     *
     * NOTE: this replays from the start. Combining it with the room's live
     * broadcast (which `useWsRoom` rejoins on reconnect) would double-deliver the
     * post-reconnect tail; the client-side reconnect wiring that avoids the
     * overlap needs the per-chunk cursor (Phase 3). Backend capability lands here.
     */
    async resumeChatStream(connectionId: string, userId: string, convId: string, messageId: string): Promise<void> {
      await chatService.get(userId, convId); // access check — throws if not a member
      const streamBuffer = getStreamBuffer();
      if (!streamBuffer) return;
      const chunks = await streamBuffer.resume(messageId);
      if (!chunks) return; // done / not_found → nothing to replay

      const reader = jsonToChunks(chunks).getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          wsHub.send(connectionId, {
            type: "chat:stream:frame",
            conversationId: convId,
            messageId,
            frame: value,
          });
        }
        wsHub.send(connectionId, { type: "chat:stream:end", conversationId: convId, messageId });
      } finally {
        reader.releaseLock();
      }
    },

    async abort(userId: string, convId: string): Promise<void> {
      await chatService.get(userId, convId);
      await createProactiveControlService(createProactiveControlRepository(db)).addHold(userId, {
        conversationId: convId,
        requirement: "stop",
        reason: "User pressed Stop",
        requestId: randomUUID(),
      });
      await createChatWakeActionRepository(db).cancelPending(convId);

      // Abort the coordinator and keep the gate until its final writes settle.
      // A subsequent user message is retained by the existing pending-rerun path.
      const controller = activeStreams.get(convId);
      if (controller) {
        controller.abort("user_cancelled");
        log.info("chat.aborted", { convId, userId });
      }

      // (2) Blunt "stop everything" escape hatch. Team members run as SEPARATE
      // streams not covered by the coordinator-turn abort above — and the
      // coordinator is usually idle while they work, so (1) alone would leave the
      // team running. Dissolve the active team so Stop actually halts the work.
      await dissolveActiveTeam(convId, "chat.team_dissolved_on_abort");
    },

    async clearConversation(userId: string, convId: string): Promise<void> {
      await chatService.get(userId, convId); // access check — throws if not a member

      // Refuse while the lead is actively streaming: clearing mid-write would race
      // the run's finalize + broadcast against the delete. The UI also disables the
      // action while streaming; this is the defensive backstop.
      if (activeStreams.has(convId)) {
        throw AppError.conflict("Stop the current response before clearing the conversation");
      }

      // Dissolve any active team — its work references the transcript we're about
      // to wipe, so leaving it running would orphan it.
      await dissolveActiveTeam(convId, "chat.team_dissolved_on_clear");

      await chatService.clearConversation(userId, convId);

      wsHub.broadcast(convId, { type: "chat:cleared", conversationId: convId });
      log.info("chat.cleared", { convId, userId });
    },

    async shutdown(reason: string, timeoutMs = 8_000): Promise<void> {
      shuttingDown = true;
      const pending = [...inFlight];
      if (pending.length === 0) return;
      log.info("chat.shutdown_abort", { count: pending.length, reason });

      let drained = 0;
      const tracked = pending.map((p) => p.then(() => void drained++));
      for (const controller of activeStreams.values()) {
        controller.abort(reason);
      }

      // Bounded like abortManager.abortAll — a run whose onEnd never fires must not
      // hang shutdown; the reconciler/reaper handles any left-behind zombie.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      });
      await Promise.race([Promise.allSettled(tracked), bound]);
      if (timer) clearTimeout(timer);

      log.info("chat.shutdown_drained", { total: pending.length, drained, timedOut: drained < pending.length });
    },
  };

  return service;
}

/**
 * Build a channel instruction block from channel meta for prompt injection.
 * Returns "" for non-channels or channels with no meta — caller handles
 * empty-string fallback to the agent's own instructions.
 */
