/**
 * Desktop chat orchestrator — the DESKTOP host of core's `runChatTurn`, the
 * counterpart to the server's chat-orchestrator.ts. Broadcasts agent output over
 * the loopback WebSocket (via the desktop wsHub) instead of the server's WS room.
 *
 * Deliberately a Phase-A subset of the server version:
 *  - 1:1 conversations only (the bound `agentId` on the conversation row) — NO
 *    teams / channels / SYSTEM_LEAD overlay, NO wake / pendingWakes.
 *  - NO Redis resume buffer (single process; a reconnect refetches history).
 *  - NO HITL tool output (desktop chat repo's finalizeToolPart is unsupported).
 *  - NO credit metering.
 * Kept from the server: the per-conversation `activeStreams` slot (one agent at a
 * time) + `pendingReruns` (a mid-flight user send coalesces into one follow-up
 * turn, never errors) + the frame/finalize ordering (every frame + chat:stream:end
 * BEFORE finalize + message:done; errors finalize empty parts).
 */

import { AgentStateKey, findSystemAgent, SYSTEM_LEAD_AGENT, type ChatConversation } from "@aibuddy/common";
import {
  AppError,
  runChatTurn,
  teamServicesRegistry,
  type AgentConfigService,
  type AgentMemberInfo,
  type AgentService,
  type ApiKeyService,
  type ChatService,
  type ChatTurnHandle,
  type DeliveryService,
  type RunChatTurnDeps,
} from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";

import type { DesktopDatabase } from "../db";
import { createTaskCompactionSnapshotRepository } from "../repositories/task-compaction-snapshot-repository";
import { createTaskToolCompactionRepository } from "../repositories/task-tool-compaction-repository";
import type { DesktopWsHub } from "../ws-hub";

const LOCAL_USER = "local-user";

type ChatFile = { path: string; filename?: string; mediaType?: string };

export interface DesktopChatOrchestrator {
  execute(userId: string, convId: string, content: string, targetAgentId?: string, files?: ChatFile[]): Promise<void>;
  abort(userId: string, convId: string): Promise<void>;
  clearConversation(userId: string, convId: string): Promise<void>;
  /** Team wake-router entry: re-run the coordinator with a reminder (member completed, etc.). */
  wake(userId: string, convId: string, coordinatorAgentId: string, reminder: string): Promise<void>;
}

export interface DesktopChatOrchestratorDeps {
  db: DesktopDatabase;
  chatService: ChatService;
  agentService: AgentService;
  agentConfigService: AgentConfigService;
  deliveryService: DeliveryService;
  apiKeyService: ApiKeyService;
  wsHub: DesktopWsHub;
  log: Logger;
  /** Enables Agent Team behavior for a lead turn (team subsystem, desktop team-wiring). */
  setupTeamContext?: RunChatTurnDeps["setupTeamContext"];
}

export function createDesktopChatOrchestrator(deps: DesktopChatOrchestratorDeps): DesktopChatOrchestrator {
  const { db, chatService, agentService, agentConfigService, deliveryService, wsHub, log } = deps;

  const activeStreams = new Map<string, AbortController>();
  const pendingReruns = new Map<string, { userId: string; targetAgentId?: string }>();
  // A wake that arrived while the coordinator was mid-turn — coalesced + re-fired
  // in the running turn's finally (mirrors pendingReruns, keyed by convId).
  const pendingWakes = new Map<string, { userId: string; coordinatorAgentId: string; reminder: string }>();

  const chatTurnDeps: RunChatTurnDeps = {
    chatService,
    agentConfigService,
    // Delivery is the only tool-capability desktop wires; knowledge / workbench /
    // schedule are server-only and intentionally omitted (their tools self-omit).
    capabilities: { deliveryService },
    // Chat-scoped compaction persistence — keyed by source_id (convId), distinct
    // from task ids, so reusing the desktop compaction repos is collision-free.
    compactionRepos: {
      snapshotRepo: createTaskCompactionSnapshotRepository(db),
      toolCompactionRepo: createTaskToolCompactionRepository(db),
    },
    // Desktop is BYOK + single-user — full ("ultra") capability. Tools / models /
    // skills are gated by runtime capability + configured keys, not by a tier.
    resolveTier: async () => "ultra",
    // Agent Team support: when the lead has the team tool, this registers the
    // team services + marks the context team-enabled (see services/team-wiring.ts).
    setupTeamContext: deps.setupTeamContext,
    // Desktop omits preference / staged uploads / credit — all optional in RunChatTurnDeps.
    log,
  };

  /**
   * Resolve who should respond into the roster shape runChatTurn wants.
   *  - A channel with no @-mention → the built-in lead (aibuddy, SYSTEM_LEAD_AGENT),
   *    which coordinates the team. Code-defined, NOT a DB agent.
   *  - A team wake targets the lead by its system id → resolve via findSystemAgent.
   *  - Otherwise the explicit @-mention, or a direct chat's bound agent.
   */
  async function resolveTargetAgent(conversation: ChatConversation, targetAgentId?: string): Promise<AgentMemberInfo> {
    const sys =
      findSystemAgent(targetAgentId) ??
      (conversation.type === "channel" && !targetAgentId ? SYSTEM_LEAD_AGENT : undefined);
    if (sys) {
      return {
        id: sys.id,
        slug: sys.slug,
        name: sys.name,
        modelId: sys.modelId,
        instructions: sys.instructions,
        tools: sys.tools,
      };
    }

    const agentId = targetAgentId ?? conversation.defaultAgentId;
    if (!agentId) throw AppError.notFound("This conversation has no agent to respond");
    const agent = await agentService.get(agentId);
    return {
      id: agent.id,
      slug: agent.slug,
      name: agent.name,
      modelId: agent.modelId,
      instructions: agent.instructions,
      tools: agent.tools,
    };
  }

  async function runChatAgent(
    userId: string,
    convId: string,
    conversation: ChatConversation,
    targetAgent: AgentMemberInfo,
    extraReminders?: string[],
  ): Promise<void> {
    if (activeStreams.has(convId)) {
      throw AppError.conflict("Agent is already responding in this conversation");
    }
    const abortController = new AbortController();
    activeStreams.set(convId, abortController);

    let agentMessageId: string | undefined;
    let chatTurn: ChatTurnHandle | undefined;

    try {
      const created = await chatService.createAgentMessage(convId, targetAgent.id);
      agentMessageId = created.id;

      wsHub.broadcast(convId, {
        type: "message:new",
        conversationId: convId,
        message: {
          id: agentMessageId,
          senderType: "agent",
          senderId: targetAgent.id,
          parts: [],
          status: "streaming",
          createdAt: created.createdAt,
        },
      });
      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.AGENT_BUILDING,
      });

      chatTurn = await runChatTurn(chatTurnDeps, {
        userId,
        convId,
        conversation,
        targetAgent,
        agentMessageId,
        abortController,
        extraReminders,
      });

      wsHub.broadcast(convId, {
        type: "agent:state",
        conversationId: convId,
        messageId: agentMessageId,
        state: AgentStateKey.GENERATING,
      });

      const reader = chatTurn.stream.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          wsHub.broadcast(convId, {
            type: "chat:stream:frame",
            conversationId: convId,
            messageId: agentMessageId,
            frame: value,
          });
        }
        wsHub.broadcast(convId, { type: "chat:stream:end", conversationId: convId, messageId: agentMessageId });
      } finally {
        reader.releaseLock();
      }

      const { parts, status } = await chatTurn.finalize();
      wsHub.broadcast(convId, {
        type: "message:done",
        conversationId: convId,
        messageId: agentMessageId,
        parts,
        status,
      });
    } catch (error) {
      const isAborted = abortController.signal.aborted;
      const status = isAborted ? "cancelled" : "error";
      log.error("chat.execution_failed", { convId, status, error });

      if (agentMessageId) {
        await chatService
          .finalizeAgentMessage(agentMessageId, convId, targetAgent.id, [], status)
          .catch((err) => log.error("chat.finalize_on_error_failed", { convId, error: err }));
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
            code: "EXECUTION_ERROR",
            message: error instanceof Error ? error.message : "Agent execution failed",
          });
        }
        wsHub.broadcast(convId, {
          type: "error",
          code: "EXECUTION_ERROR",
          message: error instanceof Error ? error.message : "Agent execution failed",
          conversationId: convId,
        });
      }
    } finally {
      chatTurn?.flushDeferredLaunches();
      activeStreams.delete(convId);

      // Answer any user follow-up that arrived while this turn held the slot — the
      // composer never locks, so the message is already in history; a fresh turn reads it.
      const rerun = pendingReruns.get(convId);
      if (rerun) {
        pendingReruns.delete(convId);
        void runResponse(rerun.userId, convId, rerun.targetAgentId).catch((err) =>
          log.error("chat.rerun_failed", { convId, error: err }),
        );
      }

      // A team wake that arrived mid-turn — re-fire now that the slot is free so
      // the coordinator reacts to the member event it missed.
      const wake = pendingWakes.get(convId);
      if (wake) {
        pendingWakes.delete(convId);
        void wakeCoordinator(wake.userId, convId, wake.coordinatorAgentId, wake.reminder).catch((err) =>
          log.error("chat.wake_rerun_failed", { convId, error: err }),
        );
      }
    }
  }

  async function runResponse(userId: string, convId: string, targetAgentId?: string): Promise<void> {
    if (activeStreams.has(convId)) {
      pendingReruns.set(convId, { userId, targetAgentId });
      return;
    }
    const conversation = await chatService.get(userId, convId);
    const targetAgent = await resolveTargetAgent(conversation, targetAgentId);
    await runChatAgent(userId, convId, conversation, targetAgent);
  }

  // Team wake-router entry: the coordinator re-runs to react to a team event
  // (member delivered, task failed, …). Coalesces if a turn is already active.
  async function wakeCoordinator(
    userId: string,
    convId: string,
    coordinatorAgentId: string,
    reminder: string,
  ): Promise<void> {
    if (activeStreams.has(convId)) {
      pendingWakes.set(convId, { userId, coordinatorAgentId, reminder });
      return;
    }
    const conversation = await chatService.get(userId, convId);
    const targetAgent = await resolveTargetAgent(conversation, coordinatorAgentId);
    await runChatAgent(userId, convId, conversation, targetAgent, [reminder]);
  }

  // Team members run as SEPARATE streams not covered by aborting the lead's chat
  // turn, so Stop / Clear must dissolve the team or its members orphan (keep
  // writing into a halted / cleared conversation). Best-effort — swallows errors.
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

  return {
    wake: wakeCoordinator,

    async execute(userId, convId, content, targetAgentId, files) {
      await chatService.get(userId, convId); // access check (throws if missing)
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
      await runResponse(userId, convId, targetAgentId);
    },

    async abort(userId, convId) {
      await chatService.get(userId, convId);
      // Stop any active team first — members outlive the lead's turn controller.
      await dissolveActiveTeam(convId, "chat.team_aborted");
      const controller = activeStreams.get(convId);
      if (controller) {
        controller.abort("user_cancelled");
        activeStreams.delete(convId);
        log.info("chat.aborted", { convId, userId });
      }
    },

    async clearConversation(userId, convId) {
      await chatService.get(userId, convId);
      if (activeStreams.has(convId)) {
        throw AppError.conflict("Stop the current response before clearing the conversation");
      }
      // A team may still be running even with the lead idle — dissolve it before wiping.
      await dissolveActiveTeam(convId, "chat.team_cleared");
      await chatService.clearConversation(userId, convId);
      wsHub.broadcast(convId, { type: "chat:cleared", conversationId: convId });
    },
  };
}

export { LOCAL_USER as CHAT_LOCAL_USER };
