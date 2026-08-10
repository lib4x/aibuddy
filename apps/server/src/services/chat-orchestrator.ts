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
  findSystemAgent,
  INTERRUPTED_TOOL_ERROR_TEXT,
  SYSTEM_LEAD_AGENT,
  terminatePendingToolParts,
  type AppMessage,
  type AppUIMessage,
  type ChatConversation,
} from "@aibuddy/common";
import { TOOL_NAME_COMPLETE, TOOL_NAME_TEAM } from "@aibuddy/common/ai/constants";
import {
  addSetupReminders,
  AppError,
  buildAgentInstructions,
  buildCompactionDeps,
  createAgentRuntimeService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createChatService,
  createCompactionModelFactory,
  createCreditService,
  createDeliveryService,
  createKanbanService,
  createKnowledgeService,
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
  saveTurnAnchor,
  seedUploadsIntoSandbox,
  TEAM_LEAD_OVERLAY,
  teamServicesRegistry,
  toAgentUIMessageStream,
  toStreamWriter,
  tryAttachToolDiscovery,
  type AgentMemberInfo,
  type NudgeScheduler,
  type StepUsageData,
} from "@aibuddy/backend";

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
import { createKnowledgeRepository } from "@/repositories/knowledge-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";
import { createCompactionSnapshotRepository } from "@/repositories/task-compaction-snapshot-repository";
import { createCompactionToolRepository } from "@/repositories/task-tool-compaction-repository";
import { setupTeamForLead } from "@/services/team-wiring";

const log = createLogger("chat-execution");

const MEMBER_DELIVERY_PART_TYPE = `tool-${TOOL_NAME_COMPLETE}`;

/**
 * Rewrite a team member's delivery message into an attributed, plain-text history
 * entry for the Coordinator's next turn. A member's stored parts carry only the
 * `complete` tool part (a delivery card for the UI); feeding that raw to the
 * Coordinator would read as a tool call IT never made, and drops the author. We
 * instead project it to `[团队成员 X 的交付] <summary> + 交付文件` so the Coordinator
 * knows WHO produced WHAT and can route a precise follow-up (continue vs. new).
 * Storage / UI are untouched — this is a read-side, model-only transform.
 */
function attributeMemberDelivery(authorName: string, parts: unknown[]): unknown[] {
  const summaries: string[] = [];
  const paths: string[] = [];
  for (const part of parts) {
    if (typeof part !== "object" || part === null) continue;
    const p = part as { type?: unknown; input?: unknown; output?: unknown };
    if (p.type !== MEMBER_DELIVERY_PART_TYPE) continue;
    const input = (p.input ?? {}) as { summary?: unknown; paths?: unknown };
    const output = (p.output ?? {}) as { artifacts?: unknown };
    if (typeof input.summary === "string" && input.summary.trim() !== "") summaries.push(input.summary.trim());
    const artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
    for (const a of artifacts) {
      const path = (a as { path?: unknown })?.path;
      if (typeof path === "string") paths.push(path);
    }
    if (paths.length === 0 && Array.isArray(input.paths)) {
      for (const path of input.paths) if (typeof path === "string") paths.push(path);
    }
  }
  const lines = [`[Delivery from team member ${authorName}]`];
  if (summaries.length > 0) lines.push(summaries.join("\n"));
  if (paths.length > 0) lines.push(`Files delivered:\n${paths.map((p) => `- ${p}`).join("\n")}`);
  if (summaries.length === 0 && paths.length === 0) lines.push("(no delivery content)");
  return [{ type: "text", text: lines.join("\n") }];
}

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

export function createChatOrchestrator(deps: ChatOrchestratorDeps = { nudgeScheduler: null }) {
  const chatService = createChatService(createChatRepository(db), { nudgeScheduler: deps.nudgeScheduler });
  const preferenceService = createPreferenceService(createPreferenceRepository(db));
  const creditService = createCreditService(createCreditRepository(db));
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const kanbanService = createKanbanService(createKanbanRepository(db));
  const knowledgeService = createKnowledgeService(createKnowledgeRepository(db));
  const deliveryService = createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client()));
  const modelService = createModelService(createModelRepository(db), apiKeyService);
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
    // Coordinator turn context — hoisted out of the try so the finally can flush
    // any member launches team_create / team_replan deferred to turn-commit.
    let leadContext: ReturnType<typeof createRuntimeContext> | undefined;

    try {
      // Create agent message placeholder + broadcast streaming start
      agentSenderId = targetAgent.id;
      const createdAgent = await chatService.createAgentMessage(convId, targetAgent.id);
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

      // Load conversation history (excluding the streaming placeholder we just created)
      const history = await chatService.getAgentHistory(convId);
      const agentMessages = history
        .filter((m) => m.id !== agentMessageId)
        .map((m) => ({
          id: m.id,
          role: m.role,
          // Member deliveries (authorName set) are attributed + flattened to text so the
          // Coordinator reads "who delivered what"; its own / channel-agent messages pass through.
          parts: m.authorName ? attributeMemberDelivery(m.authorName, m.parts) : m.parts,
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

      // agentInstructions carries channel-level + per-agent customization only.
      // Cross-tool routing / quality rules are co-located with each tool's own
      // INSTRUCTIONS block (system-prompt segment) — see task.tool.ts,
      // team.tool.ts, write-todos.tool.ts.
      const channelInstructions = buildChannelInstructions(conversation);
      // Per-conversation override → P3 "User Preference" instructions ("" if unset).
      // Channels are shared: do NOT inherit the triggering member's personal
      // global default (it would make the agent behave differently per sender).
      // The channel override is the standing contract; direct chats still
      // inherit the operator's global default.
      const preferenceInstructions = await preferenceService.buildInstructions({
        userId,
        conversationId: convId,
        inheritGlobalDefault: conversation.type !== "channel",
      });
      // The channel's MAIN agent (defaultAgentId) becomes the team LEAD when it has
      // the team tool AND there are other members to marshal. Lead is NOT a separate
      // identity: the agent keeps its MAIN constitution (a capable doer) and we APPEND
      // the TEAM_LEAD_OVERLAY (how to escalate to / coordinate a team) plus the channel
      // roster (who's available to delegate to). A solo-agent channel (no other members)
      // or an @-mentioned member stays a plain main agent and answers directly. `kind`
      // stays "main" in all cases — the team-lead posture rides in agentInstructions.
      let teamLead = "";
      let channelRoster = "";
      const isMainAgent = targetAgent.id === SYSTEM_LEAD_AGENT.id;
      if (isMainAgent && toolKeys.includes(TOOL_NAME_TEAM)) {
        const roster = (await chatService.getAgentMembers(convId)).filter(
          (a) => a.id !== targetAgent.id && a.id !== conversation.nudgeAgentId,
        );
        if (roster.length > 0) {
          teamLead = TEAM_LEAD_OVERLAY;
          const rosterLines = roster.map((a) => `- ${a.name} (agentType: "${a.slug}")`).join("\n");
          channelRoster = `This channel's members — assign each sub-task to the best-fit member by using its agentType, and use DIFFERENT members for different roles (never route everything to a single generic agent):\n${rosterLines}`;
        }
      }
      const agentInstructions =
        [teamLead, channelRoster, channelInstructions, preferenceInstructions, targetAgent.instructions]
          .filter(Boolean)
          .join("\n\n") || undefined;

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
          leadContext = context;
          // Injected tool-build services — passed to runAgentLoop (construction-time), not on the runtime
          // context. The turn-end memory job below uses the closure-scoped `memoryService` directly.
          const toolServices = {
            memoryService,
            browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
            kanbanService,
            knowledgeService,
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
              // kind is always "main" now — the team-lead posture rides in
              // agentInstructions (TEAM_LEAD_OVERLAY), not a separate constitution.
              instructions: buildAgentInstructions({ agentInstructions }),
              memory: memoryIndex || undefined,
            },
            // 本轮 assistant 消息 id —— 压缩盖进快照的 StepAddress,让 admin 按 step 对齐。
            assistantId: assistantMessageId,
            control: { abortSignal: abortController.signal },
            toolServices,
            // Persist compaction (snapshots + tool compactions) keyed by convId so a
            // long channel reuses its rolling summary across turns. In-loop reduction
            // ran regardless; this adds the cross-turn store.
            compactionRepos: chatCompactionRepos,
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

      // 写跨 turn 真实锚(后台):据本轮末步真实 usage 落 `meta:anchor`,供下一 turn preflight 种入。
      // 消息已落库(finalizeAgentMessage),锚才有效。绝不写消息流;失败仅记录,永不致命。
      // 与 task-runner 同源:同 (config, context) → buildCompactionDeps 产出一致的引擎无关核心,
      // 保证锚写入与 in-loop 步压缩器不在 model / BYOK 凭据上漂移。
      if (leadContext) {
        await saveTurnAnchor({
          ctx: { assistantId: agentMessageId, finalUsage: stepUsages.at(-1)?.usage },
          deps: buildCompactionDeps(agentConfig, leadContext),
          repos: chatCompactionRepos,
        }).catch((err) => log.error("compaction.finalize_turn_failed", { convId, err }));
      }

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
      // Commit deferred member launches now that the Coordinator turn is over
      // (team + task rows were written during the turn; only the stream spawn
      // waited for this boundary — so members start AFTER the Coordinator finishes,
      // never racing its still-streaming turn). Runs on success AND error so a
      // team created just before a failure isn't stranded; skipped on abort, since
      // a stopped run shouldn't start the members it was about to dispatch.
      if (!abortController.signal.aborted && leadContext?.team?.deferredActions?.length) {
        const launches = leadContext.team.deferredActions;
        leadContext.team.deferredActions = [];
        log.info("team.launch.flush", { convId, count: launches.length });
        for (const launch of launches) {
          try {
            launch();
          } catch (err) {
            log.error("team.launch.flush_failed", { convId, error: err });
          }
        }
      }
      markSettled();
      inFlight.delete(settled);
      activeStreams.delete(convId);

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

    await runChatAgent({ userId, convId, conversation, targetAgent });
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

  const service = {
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
        // Busy in THIS process — don't drop the wake: record it so the running
        // turn's finally re-fires it once the slot frees (prevents a quiesce /
        // delivery wake that lands mid-Coordinator-turn from being lost forever).
        log.debug("chat.wake_deferred_active", { convId, agentId });
        pendingWakes.set(convId, { userId, agentId, reminder });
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

      // (1) Abort the coordinator's chat turn if one is running. Free the
      // concurrency gate immediately so the user can start a new turn right away;
      // the aborted run keeps winding down + persisting (its `settled` stays in
      // `inFlight`, awaited by shutdown, until its `finally` clears it).
      const controller = activeStreams.get(convId);
      if (controller) {
        controller.abort("user_cancelled");
        activeStreams.delete(convId);
        log.info("chat.aborted", { convId, userId });
      }

      // (2) Blunt "stop everything" escape hatch. Team members run as SEPARATE
      // streams not covered by the coordinator-turn abort above — and the
      // coordinator is usually idle while they work, so (1) alone would leave the
      // team running. Dissolve the active team so Stop actually halts the work.
      await dissolveActiveTeam(convId, "chat.team_dissolved_on_abort");
    },

    /**
     * Clear a conversation's transcript — delete every message + its compaction
     * state, keeping the conversation, members, and settings. Distinct from
     * `remove` (delete channel). Broadcasts `chat:cleared` so every viewer drops
     * its live state + refetches the now-empty history.
     */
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

  return service;
}

export type ChatOrchestrator = ReturnType<typeof createChatOrchestrator>;

/**
 * Build a channel instruction block from channel meta for prompt injection.
 * Returns "" for non-channels or channels with no meta — caller handles
 * empty-string fallback to the agent's own instructions.
 */
function buildChannelInstructions(conversation: {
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
