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

import { AgentStateKey, TOOL_KEY_TO_NAMES, type ChatConversation, type ZapvolMessage } from "@zapvol/common";
import {
  AppError,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createChatService,
  createCreditService,
  createKanbanService,
  createMcpService,
  createMemoryService,
  createModel,
  createModelService,
  createPlaintextKeyEncryption,
  createToolDiscovery,
  describeContextLength,
  extractMemories,
  getMemoryWorkspace,
  isContextLengthError,
  NodeSandbox,
  runAgentRound,
  toUIMessageStream,
  zapvolContextSchema,
  type AgentMemberInfo,
} from "@zapvol/backend";

import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { wsRoom } from "@/lib/ws-room";
import { db } from "@/db";
import { browserBridgePool } from "@/infra/browser-bridge-pool";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { setupTeamForLead } from "@/services/team-wiring";

const log = createLogger("chat-execution");

/** Active agent streams per conversation (prevents concurrent execution) */
const activeStreams = new Map<string, AbortController>();

export function createChatExecutionService() {
  const chatService = createChatService(createChatRepository(db), log);
  const creditService = createCreditService(createCreditRepository(db), log);
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const kanbanService = createKanbanService(createKanbanRepository(db), log);
  const modelService = createModelService(createModelRepository(db), apiKeyService, log);
  const mcpService = createMcpService(
    createMcpRepository(db),
    createServerOAuthTokenRefresher(),
    injectCredentials,
    log,
  );
  const agentService = createAgentService(createAgentRepository(db), log);
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
    log,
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
   * Concurrency: takes ownership of `activeStreams[conversationId]` for
   * the duration of the run; reused by `abort()` to interrupt.
   */
  async function runAgentRoundForChat(args: {
    userId: string;
    conversationId: string;
    conversation: ChatConversation;
    targetAgent: AgentMemberInfo;
  }): Promise<void> {
    const { userId, conversationId, conversation, targetAgent } = args;

    if (activeStreams.has(conversationId)) {
      throw AppError.conflict("Agent is already responding in this conversation");
    }
    const abortController = new AbortController();
    activeStreams.set(conversationId, abortController);

    let agentMessageId: string | undefined;
    let agentSenderId: string | undefined;

    try {
      // Create agent message placeholder + broadcast streaming start
      agentSenderId = targetAgent.id;
      agentMessageId = await chatService.createAgentMessage(conversationId, targetAgent.id);

      wsRoom.broadcast(conversationId, {
        type: "message:new",
        conversationId,
        message: {
          id: agentMessageId,
          senderType: "agent",
          senderId: targetAgent.id,
          parts: [],
          status: "streaming",
          createdAt: new Date().toISOString(),
        },
      });

      wsRoom.broadcast(conversationId, {
        type: "agent:state",
        conversationId,
        messageId: agentMessageId,
        state: AgentStateKey.AGENT_BUILDING,
      });

      // Load conversation history (excluding the streaming placeholder we just created)
      const history = await chatService.getAgentHistory(conversationId);
      const agentMessages = history
        .filter((m) => m.id !== agentMessageId)
        .map((m) => ({
          id: m.id,
          role: m.role,
          parts: m.parts,
        })) as ZapvolMessage[];

      // Resolve agent config + subagents in parallel (see task-orchestrator's
      // resolveAgentSetup for reference). Uses the agent's own modelId pref.
      const userTier = await creditService.getUserTier(userId);
      const [agentConfig, subagentDefs] = await Promise.all([
        agentConfigService.resolveAgentConfig(userId, userTier, targetAgent.modelId ?? undefined),
        agentConfigService.resolveSubagentDefs(userId, userTier),
      ]);

      // Narrow tools to this agent's configured subset (intersect with tier).
      let toolKeys = agentConfig.toolKeys;
      if (targetAgent.tools?.length) {
        const tierAllowed = new Set(agentConfig.toolKeys);
        toolKeys = targetAgent.tools.filter((t) => tierAllowed.has(t));
      }

      await creditService.checkQuota(userId);

      const sandbox = new NodeSandbox(conversationId);
      await sandbox.ensureReady();

      const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
      await memorySandbox.ensureReady();
      const memoryIndex = await createMemoryService({ sandbox: memorySandbox, log }).loadIndex();

      const mcpTools = await agentConfigService.connectMcpTools(userId, conversationId);

      const charter = buildChannelCharter(conversation);
      const agentInstructions = charter
        ? targetAgent.instructions
          ? `${charter}\n\n${targetAgent.instructions}`
          : charter
        : (targetAgent.instructions ?? undefined);

      const streamStartedAt = Date.now();
      const assistantMessageId = agentMessageId;
      let stepUsages: Awaited<ReturnType<typeof runAgentRound>>["stepUsages"] = [];
      let finalParts: unknown[] = [];

      const uiStream = createUIMessageStream<ZapvolMessage>({
        generateId: () => assistantMessageId,
        execute: async ({ writer }) => {
          const context = zapvolContextSchema.parse({
            taskId: conversationId,
            userId,
            sandbox,
            memorySandbox,
            writer,
            browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
            kanbanService,
          });
          context.addReminder("Never use emojis or special symbols in the output.");
          context.workspace = process.env.SANDBOX_WORKDIR?.trim() || sandbox.workspace;
          context.subagentDefs = subagentDefs;
          setupTeamForLead(context, toolKeys, db);

          if (mcpTools && Object.keys(mcpTools).length > 0) {
            const coreToolNames = toolKeys.flatMap((key) => TOOL_KEY_TO_NAMES[key] ?? [key]);
            const pool = createToolDiscovery(mcpTools, coreToolNames, agentConfig.contextWindow);
            if (pool) context.toolDiscovery = pool;
          }

          const runResult = await runAgentRound({
            context,
            modelId: agentConfig.modelId,
            maxSteps: agentConfig.maxSteps,
            toolKeys,
            stopConditions: agentConfig.stopConditions,
            providerKey: agentConfig.providerKey,
            mcpTools,
            memory: memoryIndex || undefined,
            agentInstructions,
            messages: agentMessages,
            assistantMessageId,
            contextWindow: agentConfig.contextWindow,
            compactionModelId: agentConfig.compactionModelId,
            logger: log,
            abortSignal: abortController.signal,
          });
          stepUsages = runResult.stepUsages;

          writer.merge(
            toUIMessageStream(runResult.agentStream, {
              context,
              modelId: agentConfig.modelId,
              assistantMessageId,
              createdAt: streamStartedAt,
              messages: agentMessages,
            }),
          );
        },
        onFinish: async ({ messages }) => {
          const lastAssistant = messages.findLast((m) => m.role === "assistant");
          finalParts = (lastAssistant?.parts ?? []) as unknown[];
        },
      });

      wsRoom.broadcast(conversationId, {
        type: "agent:state",
        conversationId,
        messageId: agentMessageId,
        state: AgentStateKey.GENERATING,
      });

      const reader = uiStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          wsRoom.broadcast(conversationId, {
            type: "chat:stream:frame",
            conversationId,
            messageId: agentMessageId,
            frame: value,
          });
        }
        wsRoom.broadcast(conversationId, {
          type: "chat:stream:end",
          conversationId,
          messageId: agentMessageId,
        });
      } finally {
        reader.releaseLock();
      }

      await chatService.finalizeAgentMessage(agentMessageId, conversationId, targetAgent.id, finalParts, "completed");

      wsRoom.broadcast(conversationId, {
        type: "message:done",
        conversationId,
        messageId: agentMessageId,
        parts: finalParts,
        status: "completed",
      });

      const totalTokens = stepUsages.reduce((sum, s) => sum + (s.usage.totalTokens ?? 0), 0);
      if (totalTokens > 0) {
        void creditService.consume(userId, conversationId, agentMessageId, totalTokens).catch((err) => {
          log.error("credit.consume_failed", { conversationId, error: err });
        });
      }

      if (memorySandbox) {
        void extractMemories({
          messages: agentMessages,
          memorySandbox,
          createModel: (id: string) => createModel(id, agentConfig.providerKey),
          compactionModelId: agentConfig.compactionModelId,
          log,
        });
      }

      log.info("chat.execution_completed", {
        conversationId,
        agentMessageId,
        steps: stepUsages.length,
        totalTokens,
      });
    } catch (error) {
      const isAborted = abortController.signal.aborted;
      const status = isAborted ? "cancelled" : "error";

      const description = isContextLengthError(error) ? describeContextLength(error) : null;
      if (description) {
        log.error("compaction.context_length_exceeded", { conversationId, status, ...description.logContext });
      } else {
        log.error("chat.execution_failed", { conversationId, status, error });
      }

      if (agentMessageId) {
        await chatService
          .finalizeAgentMessage(agentMessageId, conversationId, agentSenderId ?? "", [], status)
          .catch((err) => {
            log.error("agent_message.finalize_on_error_failed", { conversationId, error: err });
          });

        wsRoom.broadcast(conversationId, {
          type: "message:done",
          conversationId,
          messageId: agentMessageId,
          parts: [],
          status,
        });
      }

      if (!isAborted) {
        if (agentMessageId) {
          wsRoom.broadcast(conversationId, {
            type: "chat:stream:error",
            conversationId,
            messageId: agentMessageId,
            code: description ? description.code : "EXECUTION_ERROR",
            message: description
              ? description.userMessage
              : error instanceof Error
                ? error.message
                : "Agent execution failed",
          });
        }
        wsRoom.broadcast(conversationId, {
          type: "error",
          code: description ? description.code : "EXECUTION_ERROR",
          message: description
            ? description.userMessage
            : error instanceof Error
              ? error.message
              : "Agent execution failed",
          conversationId,
        });

        throw error;
      }
    } finally {
      activeStreams.delete(conversationId);
    }
  }

  return {
    /**
     * Execute an agent response in a chat conversation.
     * Broadcasts via WS room instead of returning a Response.
     */
    async execute(userId: string, conversationId: string, content: string, targetAgentId?: string): Promise<void> {
      // 1. Verify access + read conversation type for dispatch policy
      const conversation = await chatService.get(userId, conversationId);
      const isChannel = conversation.type === "channel";

      // 2. Persist user message + broadcast (always, even when no agent will respond)
      const userMessage = await chatService.sendMessage(userId, conversationId, content);
      wsRoom.broadcast(conversationId, {
        type: "message:new",
        conversationId,
        message: {
          id: userMessage.id,
          senderType: "user",
          senderId: userId,
          parts: userMessage.parts,
          status: "completed",
          createdAt: userMessage.createdAt,
        },
      });

      // 3. Resolve target agent — channel-aware policy:
      //   - explicit targetAgentId → that agent (404 if not a member)
      //   - channel + no mention → silence (humans-only post; no agent invoked)
      //   - direct/group + no mention → fall back to first agent (legacy 1-on-1 behavior)
      const agents = await chatService.getAgentMembers(conversationId);
      let targetAgent;
      if (targetAgentId) {
        targetAgent = agents.find((a) => a.id === targetAgentId);
        if (!targetAgent) {
          throw AppError.notFound("Mentioned agent is not a member of this conversation");
        }
      } else if (isChannel) {
        log.info("chat.channel_silent", { conversationId, reason: "no_mention" });
        return;
      } else {
        targetAgent = agents[0];
        if (!targetAgent) {
          throw AppError.notFound("No agent found in this conversation");
        }
      }

      // 4. Run agent (delegates to shared helper — same path used by submitToolOutput)
      await runAgentRoundForChat({ userId, conversationId, conversation, targetAgent });
    },

    /**
     * Submit a structured tool output for a pending HITL tool call (e.g.
     * `ask_user_question` form submission). Resolves M1's tool part in DB,
     * broadcasts `message:updated`, then runs a fresh agent round (M2) so
     * the agent sees the now-resolved tool call and continues.
     */
    async submitToolOutput(
      userId: string,
      conversationId: string,
      messageId: string,
      toolCallId: string,
      output: unknown,
    ): Promise<void> {
      // Apply the tool output (assertAccess + atomic state transition).
      // Returns the agent that issued the tool call — used to pick the
      // same agent for the continuation run.
      const { message, agentId } = await chatService.applyToolOutput(
        userId,
        conversationId,
        messageId,
        toolCallId,
        output,
      );

      // Broadcast in-place edit so all room members see the tool transition
      // from "input-available" to "output-available" without restreaming M1.
      wsRoom.broadcast(conversationId, {
        type: "message:updated",
        conversationId,
        messageId,
        parts: message.parts,
      });

      // Re-fetch conversation for charter (applyToolOutput already verified access)
      const conversation = await chatService.get(userId, conversationId);
      if (!conversation) throw AppError.notFound("Conversation not found");

      // The continuation agent is the one who issued the tool call.
      const agents = await chatService.getAgentMembers(conversationId);
      const targetAgent = agents.find((a) => a.id === agentId);
      if (!targetAgent) {
        throw AppError.notFound("Agent that issued the tool call is no longer a member of this conversation");
      }

      await runAgentRoundForChat({ userId, conversationId, conversation, targetAgent });
    },

    /**
     * Abort an active agent stream in a conversation.
     */
    async abort(userId: string, conversationId: string): Promise<void> {
      await chatService.get(userId, conversationId);

      const controller = activeStreams.get(conversationId);
      if (!controller) {
        log.warn("abort.not_found", { conversationId });
        return;
      }

      controller.abort("user_cancelled");
      activeStreams.delete(conversationId);
      log.info("chat.aborted", { conversationId, userId });
    },
  };
}

export type ChatExecutionService = ReturnType<typeof createChatExecutionService>;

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
