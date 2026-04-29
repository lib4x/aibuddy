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

import type { ZapvolMessage } from "@zapvol/common";
import { AgentStateKey } from "@zapvol/common";
import {
  AppError,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createBrowserBridgeFromPool,
  createChatService,
  createCreditService,
  createMcpService,
  createMemoryService,
  createModel,
  createModelService,
  createPlaintextKeyEncryption,
  describeContextLength,
  extractMemories,
  getMemoryWorkspace,
  isContextLengthError,
  NodeSandbox,
  runAgentRound,
  zapvolContextSchema,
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
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";

const log = createLogger("chat-execution");

/** Active agent streams per conversation (prevents concurrent execution) */
const activeStreams = new Map<string, AbortController>();

export function createChatExecutionService() {
  const chatService = createChatService(createChatRepository(db), log);
  const creditService = createCreditService(createCreditRepository(db), log);
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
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

  return {
    /**
     * Execute an agent response in a chat conversation.
     * Broadcasts via WS room instead of returning a Response.
     */
    async execute(userId: string, conversationId: string, content: string, targetAgentId?: string): Promise<void> {
      // 1. Verify access (throws NOT_FOUND if user not a member)
      await chatService.get(userId, conversationId);

      // 2. Prevent concurrent execution in the same conversation
      if (activeStreams.has(conversationId)) {
        throw AppError.conflict("Agent is already responding in this conversation");
      }

      const abortController = new AbortController();
      activeStreams.set(conversationId, abortController);

      let agentMessageId: string | undefined;
      let agentSenderId: string | undefined;

      try {
        // 3. Persist user message + broadcast to room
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

        // 4. Resolve target agent
        const agents = await chatService.getAgentMembers(conversationId);
        const targetAgent = targetAgentId ? agents.find((a) => a.id === targetAgentId) : agents[0];

        if (!targetAgent) {
          throw AppError.notFound("No agent found in this conversation");
        }

        // 5. Create agent message placeholder
        agentSenderId = targetAgent.id;
        agentMessageId = await chatService.createAgentMessage(conversationId, targetAgent.id);

        // Broadcast streaming message start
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

        // 6. Broadcast agent state
        wsRoom.broadcast(conversationId, {
          type: "agent:state",
          conversationId,
          messageId: agentMessageId,
          state: AgentStateKey.AGENT_BUILDING,
        });

        // 7. Load conversation history for agent
        const history = await chatService.getAgentHistory(conversationId);

        // Convert to ZapvolMessage format (excluding the streaming placeholder)
        const agentMessages = history
          .filter((m) => m.id !== agentMessageId)
          .map((m) => ({
            id: m.id,
            role: m.role,
            parts: m.parts,
          })) as ZapvolMessage[];

        // 8. Resolve agent config (use agent's own model if configured)
        const userTier = await creditService.getUserTier(userId);
        const agentConfig = await agentConfigService.resolveAgentConfig(
          userId,
          userTier,
          targetAgent.modelId ?? undefined,
        );

        // Narrow tools to agent's configured subset (intersect with tier-allowed tools)
        let toolKeys = agentConfig.toolKeys;
        if (targetAgent.tools?.length) {
          const tierAllowed = new Set(agentConfig.toolKeys);
          toolKeys = targetAgent.tools.filter((t) => tierAllowed.has(t));
        }

        // Pre-stream credit check
        await creditService.checkQuota(userId);

        // 9. Run agent stream (consume textStream directly via WS, no UI stream needed)
        const sandbox = new NodeSandbox(conversationId);
        await sandbox.ensureReady();

        // Memory sandbox (persistent, cross-session)
        const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
        await memorySandbox.ensureReady();
        const memoryIndex = await createMemoryService({ sandbox: memorySandbox, log }).loadIndex();

        const context = zapvolContextSchema.parse({
          taskId: conversationId, // reuse taskId field for conversationId
          userId,
          sandbox,
          memorySandbox,
          browserBridge: createBrowserBridgeFromPool(browserBridgePool, userId),
        });
        context.addReminder("Never use emojis or special symbols in the output.");

        const { agentStream, stepUsages } = await runAgentRound({
          context,
          modelId: agentConfig.modelId,
          maxSteps: agentConfig.maxSteps,
          toolKeys,
          stopConditions: agentConfig.stopConditions,
          providerKey: agentConfig.providerKey,
          memory: memoryIndex || undefined,
          agentInstructions: targetAgent.instructions ?? undefined,
          messages: agentMessages,
          assistantMessageId: agentMessageId,
          contextWindow: agentConfig.contextWindow,
          compactionModelId: agentConfig.compactionModelId,
          logger: log,
          abortSignal: abortController.signal,
        });

        // 10. Consume textStream directly and broadcast deltas via WS
        wsRoom.broadcast(conversationId, {
          type: "agent:state",
          conversationId,
          messageId: agentMessageId,
          state: AgentStateKey.GENERATING,
        });

        let accumulatedText = "";
        for await (const delta of agentStream.textStream) {
          accumulatedText += delta;
          wsRoom.broadcast(conversationId, {
            type: "message:chunk",
            conversationId,
            messageId: agentMessageId,
            delta,
          });
        }

        const finalParts: unknown[] = accumulatedText ? [{ type: "text", text: accumulatedText }] : [];

        // 11. Finalize agent message
        await chatService.finalizeAgentMessage(agentMessageId, conversationId, targetAgent.id, finalParts, "completed");

        // Broadcast completion
        wsRoom.broadcast(conversationId, {
          type: "message:done",
          conversationId,
          messageId: agentMessageId,
          parts: finalParts,
          status: "completed",
        });

        // 12. Deduct credits
        const totalTokens = stepUsages.reduce((sum, s) => sum + (s.usage.totalTokens ?? 0), 0);
        if (totalTokens > 0) {
          void creditService.consume(userId, conversationId, agentMessageId, totalTokens).catch((err) => {
            log.error("credit.consume_failed", { conversationId, error: err });
          });
        }

        // Memory extraction (background)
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

        // 状态机 §8.4.5 D2：context length 超限单独识别 + 给用户友好提示，避免 raw stack
        const description = isContextLengthError(error) ? describeContextLength(error) : null;
        if (description) {
          log.error("compaction.context_length_exceeded", { conversationId, status, ...description.logContext });
        } else {
          log.error("chat.execution_failed", { conversationId, status, error });
        }

        // Finalize the streaming message in DB + broadcast done so frontend exits streaming state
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
          // Broadcast error to room (skip for user-initiated abort)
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

          // Re-throw so ws-service can log/send connection-level error
          throw error;
        }
        // Abort is expected — don't re-throw
      } finally {
        activeStreams.delete(conversationId);
      }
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
