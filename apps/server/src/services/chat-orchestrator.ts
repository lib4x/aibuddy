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

import { createUIMessageStream } from "ai";

import {
  AgentStateKey,
  DataPartEvent,
  INTERRUPTED_TOOL_ERROR_TEXT,
  terminatePendingToolParts,
  type AppMessage,
  type AppUIMessage,
  type ChatConversation,
} from "@zapvol/common";
import {
  addSetupReminders,
  AppError,
  createAgentRuntimeService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createChatService,
  createCompactionModelFactory,
  createCreditService,
  createDeliveryService,
  createKanbanService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createPreferenceService,
  createRuntimeContext,
  createSandbox,
  createUserMemoryService,
  describeContextLength,
  extractMemories,
  getSandboxWorkspace,
  injectUserSkills,
  isContextLengthError,
  runAgentLoop,
  seedUploadsIntoSandbox,
  toAgentUIMessageStream,
  toStreamWriter,
  tryAttachToolDiscovery,
  type AgentMemberInfo,
  type NudgeScheduler,
  type StepUsageData,
} from "@zapvol/backend";

import { SHUTDOWN_ABORT_REASON } from "@/lib/abort-manager";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { createR2Client } from "@/lib/r2";
import { getWakeLocker } from "@/lib/wake-lock";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { getStreamBuffer } from "@/infra/redis-stream-buffer";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { chunksToJson, jsonToChunks } from "@/infra/ui-chunk-codec";
import { uploadStaging } from "@/infra/upload-staging";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createDeliveryRepository } from "@/repositories/delivery-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { setupTeamForLead } from "@/services/team-wiring";

const log = createLogger("chat-execution");

/**
 * Active agent streams per conversation — the concurrency gate (one running
 * agent per conversation). `abort()` removes its entry immediately so a user can
 * start a new turn the moment they Stop, without waiting for the aborted turn to
 * finish winding down.
 */
const activeStreams = new Map<string, AbortController>();

/**
 * In-flight run completions — each run's `settled` promise, resolved in its
 * `finally`. Kept SEPARATE from `activeStreams` (the concurrency gate) so that
 * graceful shutdown can await a run winding down + persisting even after a user
 * Stop already freed the gate. `shutdown()` awaits every entry here.
 */
const inFlight = new Set<Promise<void>>();

export interface ChatOrchestratorDeps {
  /** When set, every non-nudge write rearms the channel's idle countdown. */
  nudgeScheduler: NudgeScheduler | null;
}

export function createChatOrchestrator(deps: ChatOrchestratorDeps = { nudgeScheduler: null }) {
  const chatService = createChatService(createChatRepository(db), { nudgeScheduler: deps.nudgeScheduler });
  const preferenceService = createPreferenceService(createPreferenceRepository(db));
  const creditService = createCreditService(createCreditRepository(db));
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const kanbanService = createKanbanService(createKanbanRepository(db));
  const deliveryService = createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client()));
  const modelService = createModelService(createModelRepository(db), apiKeyService);
  const mcpService = createMcpService(createMcpRepository(db), createServerOAuthTokenRefresher(), injectCredentials);
  const agentService = createAgentService(createAgentRepository(db));
  const agentRuntimeService = createAgentRuntimeService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
  );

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
  }): Promise<void> {
    const { userId, convId, conversation, targetAgent, extraReminders } = args;

    if (activeStreams.has(convId)) {
      throw AppError.conflict("Agent is already responding in this conversation");
    }
    const abortController = new AbortController();
    const { promise: settled, resolve: markSettled } = Promise.withResolvers<void>();
    activeStreams.set(convId, abortController);
    inFlight.add(settled);

    let agentMessageId: string | undefined;
    let agentSenderId: string | undefined;

    try {
      // Create agent message placeholder + broadcast streaming start
      agentSenderId = targetAgent.id;
      agentMessageId = await chatService.createAgentMessage(convId, targetAgent.id);

      wsHub.broadcast(convId, {
        type: "message:new",
        conversationId: convId,
        message: {
          id: agentMessageId,
          senderType: "agent",
          senderId: targetAgent.id,
          parts: [],
          status: "streaming",
          createdAt: new Date().toISOString(),
        },
      });

      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.AGENT_BUILDING,
      });

      // Load conversation history (excluding the streaming placeholder we just created)
      const history = await chatService.getAgentHistory(convId);
      const agentMessages = history
        .filter((m) => m.id !== agentMessageId)
        .map((m) => ({
          id: m.id,
          role: m.role,
          parts: m.parts,
        })) as AppMessage[];

      // Kick off MCP connection concurrently with the rest of setup — it only needs
      // userId + convId, so the network-bound connect overlaps config/sandbox/memory
      // resolution. connectMcpTools swallows its own errors (returns undefined), so
      // this never rejects; awaited below at the consumption point.
      const mcpToolsPromise = agentRuntimeService.connectMcpTools(userId, convId);

      // Resolve agent config + subagents in parallel (see task-orchestrator's
      // buildAgentSetup for reference). Uses the agent's own modelId pref.
      const userTier = await creditService.getUserTier(userId);
      const [agentConfig, subagentDefs] = await Promise.all([
        agentRuntimeService.buildRuntimeConfig(userId, userTier, targetAgent.modelId ?? undefined),
        agentRuntimeService.buildSubagentDefs(userId, userTier),
      ]);

      // Compaction credential is decided in buildRuntimeConfig (BYOK → main model's key;
      // platform → gateway), and flows to agent-loop via config. Reuse it for memory.
      const compactionProviderKeys = agentConfig.compactionProviderKeys;

      // Narrow tools to this agent's configured subset (intersect with tier).
      // `agent.tools` is jsonb; three shapes the seed/admin currently produce:
      //   - null    → inherit the full tier toolset
      //   - "*"     → wildcard, same as null (db-seed convention for general agent)
      //   - string[] → explicit subset; intersect with what the tier allows
      let toolKeys = agentConfig.toolKeys;
      const agentTools = targetAgent.tools;
      if (Array.isArray(agentTools) && agentTools.length > 0) {
        const tierAllowed = new Set(agentConfig.toolKeys);
        toolKeys = agentTools.filter((t) => tierAllowed.has(t));
      }

      await creditService.checkQuota(userId);

      const sandbox = createSandbox({ id: convId });
      await sandbox.ensureReady();

      // Seed uploads referenced by the newest user message into the sandbox, so
      // `read_file` / shell can reach attachments staged at compose time. Mirrors
      // task-orchestrator; idempotent + best-effort.
      const lastUserMsg = [...agentMessages].reverse().find((m) => m.role === "user");
      if (lastUserMsg && Array.isArray(lastUserMsg.parts)) {
        await seedUploadsIntoSandbox({ sandbox, staging: uploadStaging, userId, parts: lastUserMsg.parts, log });
      }

      // Memory service: per-user persistent store (fs-backed) owned internally — callers
      // only touch the service, never the storage backend.
      const memoryService = createUserMemoryService({ userId, log });
      const memoryIndex = await memoryService.loadIndex();

      const mcpTools = await mcpToolsPromise;
      const mcpServerNames = await agentRuntimeService.getMcpServerNames(convId);

      // extraInstructions carries channel-level + per-agent customization only.
      // Cross-tool routing / quality rules are co-located with each tool's own
      // INSTRUCTIONS block (system-prompt segment) — see task.tool.ts,
      // team.tool.ts, write-todos.tool.ts.
      const charter = buildChannelCharter(conversation);
      // Per-conversation override → P3 "User Preference" charter ("" if unset).
      // Channels are shared: do NOT inherit the triggering member's personal
      // global default (it would make the agent behave differently per sender).
      // The channel override is the standing contract; direct chats still
      // inherit the operator's global default.
      const prefsCharter = await preferenceService.buildCharter({
        userId,
        conversationId: convId,
        inheritGlobalDefault: conversation.type !== "channel",
      });
      const extraInstructions =
        [charter, prefsCharter, targetAgent.instructions].filter(Boolean).join("\n\n") || undefined;

      const streamStartedAt = Date.now();
      const assistantMessageId = agentMessageId;
      let stepUsages: StepUsageData[] = [];
      let finalParts: unknown[] = [];

      const uiStream = createUIMessageStream<AppUIMessage>({
        generateId: () => assistantMessageId,
        execute: async ({ writer }) => {
          const context = createRuntimeContext({
            taskId: convId,
            userId,
            sandbox,
            writer: toStreamWriter(writer),
          });
          // Injected tool-build services — passed to runAgentLoop (construction-time), not on the runtime
          // context. The turn-end memory job below uses the closure-scoped `memoryService` directly.
          const toolServices = {
            memoryService,
            browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
            kanbanService,
            deliveryService,
            subagentDefs,
          };
          addSetupReminders(context, extraReminders);
          context.workspace = getSandboxWorkspace(sandbox);

          // App-layer wiring that backend doesn't know about:
          // team-wiring depends on the PG database which lives here.
          setupTeamForLead(context, toolKeys, db, targetAgent.id);

          tryAttachToolDiscovery(context, mcpTools, toolKeys, mcpServerNames);

          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.AGENT_BUILDING,
            type: "progress",
          });

          const injectedMessages = await injectUserSkills({ messages: agentMessages, context, toolKeys });

          const runResult = await runAgentLoop({
            context,
            // toolKeys 在此 override(tier ∩ agent.tools)
            config: { ...agentConfig, toolKeys },
            input: {
              messages: injectedMessages,
              mcpTools,
              extraInstructions,
              memory: memoryIndex || undefined,
            },
            // 本轮 assistant 消息 id —— 压缩盖进快照的 StepAddress,让 admin 按 step 对齐。
            assistantId: assistantMessageId,
            control: { abortSignal: abortController.signal },
            toolServices,
          });

          context.writeTransient(DataPartEvent.AGENT_STATE, {
            text: AgentStateKey.AGENT_RUNNING,
            type: "progress",
          });

          writer.merge(
            toAgentUIMessageStream(runResult.agentStream, {
              context,
              modelId: agentConfig.model.id,
              assistantMessageId,
              createdAt: streamStartedAt,
              messages: agentMessages,
            }),
          );

          stepUsages = runResult.stepUsages;
        },
        onEnd: async ({ messages }) => {
          const lastAssistant = messages.findLast((m) => m.role === "assistant");
          finalParts = (lastAssistant?.parts ?? []) as unknown[];
        },
      });

      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.GENERATING,
      });

      // Tee the agent chunk stream: one branch drives the live room broadcast
      // (unchanged — error propagation / abort handling all keyed off this reader),
      // the other is buffered to Redis so a reconnecting client can replay this
      // message via `resumeChatStream` (same store + codec the SSE path uses). The
      // buffer drain is client-independent, so the agent still completes on disconnect.
      let liveStream = uiStream;
      const streamBuffer = getStreamBuffer();
      if (streamBuffer) {
        const [live, forStore] = uiStream.tee();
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

      // 优雅 abort(用户 Stop / stepMs / totalMs)下流会 close 走到这里(done),而非抛进 catch。
      // 在途工具此时是停在 input-available 的孤儿 —— 收尾成终态,否则前端永久 shimmer;
      // 消息状态一并落成 cancelled,与 part 终态、页面呈现保持一致。
      const aborted = abortController.signal.aborted;
      const donePartsRaw = finalParts;
      const doneParts = aborted ? terminatePendingToolParts(donePartsRaw, INTERRUPTED_TOOL_ERROR_TEXT) : donePartsRaw;
      // 服务器优雅停机打断 vs 用户 Stop —— 记录来源便于事后排查(部署 churn)。消息状态
      // 仍落 "cancelled":chat 消息没有独立的终态指标面,再引入一个 status 会横扫 schema /
      // ws / 前端 / i18n 收益甚微。区分只体现在日志。
      if (aborted && abortController.signal.reason === SHUTDOWN_ABORT_REASON) {
        log.info("chat.interrupted", { convId, agentMessageId });
      }
      const doneStatus = aborted ? "cancelled" : "completed";

      await chatService.finalizeAgentMessage(agentMessageId, convId, targetAgent.id, doneParts, doneStatus);

      wsHub.broadcast(convId, {
        type: "message:done",
        conversationId: convId,
        messageId: agentMessageId,
        parts: doneParts,
        status: doneStatus,
      });

      const totalTokens = stepUsages.reduce((sum, s) => sum + (s.usage.totalTokens ?? 0), 0);
      if (totalTokens > 0) {
        void creditService.consume(userId, convId, agentMessageId, totalTokens).catch((err) => {
          log.error("credit.consume_failed", { convId, error: err });
        });
      }

      if (memoryService) {
        void extractMemories({
          messages: agentMessages,
          memoryService,
          createModel: createCompactionModelFactory({ providerKeys: compactionProviderKeys }),
          compactionModelId: agentConfig.compactionModel.id,
          log,
        });
      }

      log.info("chat.execution_completed", {
        convId,
        agentMessageId,
        steps: stepUsages.length,
        totalTokens,
      });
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
        await chatService.finalizeAgentMessage(agentMessageId, convId, agentSenderId ?? "", [], status).catch((err) => {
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
    } finally {
      markSettled();
      inFlight.delete(settled);
      activeStreams.delete(convId);
    }
  }

  return {
    /**
     * Execute an agent response in a chat conversation.
     * Broadcasts via WS room instead of returning a Response.
     */
    async execute(
      userId: string,
      convId: string,
      content: string,
      targetAgentId?: string,
      files?: Array<{ path: string; filename?: string; mediaType?: string }>,
    ): Promise<void> {
      // 1. Verify access
      const conversation = await chatService.get(userId, convId);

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

      // 3. Resolve target agent:
      //   - explicit targetAgentId → that agent (404 if not a member)
      //   - channel with conversation.defaultAgentId set → that agent
      //   - else → first agent member (legacy behaviour for direct/group + un-
      //     configured channels). nudgeAgentId is filtered out so a channel
      //     that only has a Nudge bound doesn't end up dispatching user
      //     messages to the Nudge agent.
      const agents = await chatService.getAgentMembers(convId);
      let targetAgent;
      if (targetAgentId) {
        targetAgent = agents.find((a) => a.id === targetAgentId);
        if (!targetAgent) {
          throw AppError.notFound("Mentioned agent is not a member of this conversation");
        }
      } else if (conversation.defaultAgentId) {
        targetAgent = agents.find((a) => a.id === conversation.defaultAgentId);
        if (!targetAgent) {
          throw AppError.notFound("Channel default agent is no longer a member of this conversation");
        }
      } else {
        // Fall back to the first non-nudge agent member.
        targetAgent = agents.find((a) => a.id !== conversation.nudgeAgentId);
        if (!targetAgent) {
          throw AppError.notFound("No agent found in this conversation");
        }
      }

      // 4. Run agent (delegates to shared helper — same path used by submitToolOutput)
      await runChatAgent({ userId, convId, conversation, targetAgent });
    },

    /**
     * Submit a structured tool output for a pending HITL tool call (e.g.
     * `ask_user_question` form submission). Resolves M1's tool part in DB,
     * broadcasts `message:updated`, then runs a fresh agent round (M2) so
     * the agent sees the now-resolved tool call and continues.
     */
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

      // Re-fetch conversation for charter (applyToolOutput already verified access)
      const conversation = await chatService.get(userId, convId);
      if (!conversation) throw AppError.notFound("Conversation not found");

      // The continuation agent is the one who issued the tool call.
      const agents = await chatService.getAgentMembers(convId);
      const targetAgent = agents.find((a) => a.id === agentId);
      if (!targetAgent) {
        throw AppError.notFound("Agent that issued the tool call is no longer a member of this conversation");
      }

      await runChatAgent({ userId, convId, conversation, targetAgent });
    },

    /**
     * Wake an agent in a conversation in response to an external event
     * (team member progress, scheduled cron, future external webhook).
     * The agent runs a fresh turn seeing the wake reason as a step-local
     * reminder; the reason is NOT persisted to conversation history.
     *
     * Idempotency: if the agent is already running in this conversation,
     * the call is a no-op — event-bus continues to fire on later events,
     * and the current turn will end naturally before any pending wake
     * matters. We intentionally do not queue wake events.
     *
     * Errors are swallowed (logged only) because wake callers are
     * fire-and-forget (event-bus subscribers / cron tickers) — they have
     * nowhere to report execution failures.
     */
    async wake(userId: string, convId: string, agentId: string, reminder: string): Promise<void> {
      // 进程内 fast-path：本节点已经在跑同一 conv 的 agent 就直接 skip，避免一次
      // Redis 往返。`activeStreams` 是进程内 Map，单节点命中率最高的就是这条。
      if (activeStreams.has(convId)) {
        log.debug("chat.wake_skipped_active", { convId, agentId });
        return;
      }

      // 跨节点 acquire —— bus pub/sub 把同一事件 fan-out 到所有节点，这里靠 Redis
      // 锁选出唯一执行者。抢不到说明别的节点正在跑，silent skip。
      // heartbeat 在 agent 跑期间持续续约；finally 中 release。
      const wakeLocker = getWakeLocker();
      const lockHandle = await wakeLocker.acquire(`conv:${convId}`);
      if (!lockHandle) {
        log.debug("chat.wake_lock_held_elsewhere", { convId, agentId });
        return;
      }

      const stopHeartbeat = lockHandle.startHeartbeat();
      try {
        const conversation = await chatService.get(userId, convId);
        const agents = await chatService.getAgentMembers(convId);
        const targetAgent = agents.find((a) => a.id === agentId);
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
      } finally {
        stopHeartbeat();
        await lockHandle.release();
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

    /**
     * Abort an active agent stream in a conversation.
     */
    async abort(userId: string, convId: string): Promise<void> {
      await chatService.get(userId, convId);

      const controller = activeStreams.get(convId);
      if (!controller) {
        log.warn("abort.not_found", { convId });
        return;
      }

      // Free the concurrency gate immediately so the user can start a new turn
      // right away. The aborted run keeps winding down + persisting; its `settled`
      // stays in `inFlight` (awaited by shutdown) until its `finally` clears it.
      controller.abort("user_cancelled");
      activeStreams.delete(convId);
      log.info("chat.aborted", { convId, userId });
    },

    /**
     * Graceful shutdown — abort every in-flight chat/team-lead/wake turn and
     * await each one winding down + persisting its partial message. Awaits
     * `inFlight` (not `activeStreams`) so a run a user Stop'd moments earlier —
     * already off the gate but still finalizing — is drained too. Called from the
     * server's SIGTERM handler; bounded by the process hard-exit timer.
     */
    async shutdown(reason: string, timeoutMs = 8_000): Promise<void> {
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
}

export type ChatOrchestrator = ReturnType<typeof createChatOrchestrator>;

/**
 * Build a charter block from channel meta for prompt injection.
 * Returns "" for non-channels or channels with no meta — caller handles
 * empty-string fallback to the agent's own instructions.
 */
function buildChannelCharter(conversation: {
  type: string;
  slug: string | null;
  description: string | null;
  topic: string | null;
}): string {
  if (conversation.type !== "channel") return "";
  if (!conversation.description && !conversation.topic) return "";

  const lines: string[] = [];
  lines.push(`You are participating in channel #${conversation.slug ?? "channel"}.`);
  if (conversation.description) {
    lines.push(`About this channel: ${conversation.description}`);
  }
  if (conversation.topic) {
    lines.push(`Current topic: ${conversation.topic}`);
  }
  lines.push("Adapt your responses to fit this channel's purpose and ongoing topic.");
  return lines.join("\n");
}
