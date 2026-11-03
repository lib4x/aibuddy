/**
 * Desktop team wiring — the single-process counterpart of the server's
 * team-wiring.ts. Registers the core Agent Team services (coordinator +
 * execution + event bus) over an IN-MEMORY team repository + IN-MEMORY bus
 * (no Redis / no cross-process wake lock — a desktop app is one process), and
 * builds the member-wake runtime + member→chat-timeline sink over the desktop
 * SQLite chat repo + loopback ws-hub.
 *
 * Teams are ephemeral runtime state here: an in-flight team is lost on restart
 * (its live streams would be dead anyway). Member DELIVERIES still persist as
 * chat_message rows via the member-chat sink, so the transcript survives.
 */

import { eq } from "drizzle-orm";

import type { TeamMember } from "@aibuddy/common";
import { TOOL_NAME_COMPLETE, TOOL_NAME_TEAM } from "@aibuddy/common/ai/constants";
import {
  buildMemberContext,
  createInMemoryTeamEventBus,
  createInMemoryTeamRepository,
  createTeamCoordinator,
  createTeamExecutionService,
  teamServicesRegistry,
  type AgentConfigService,
  type ChatRepository,
  type CreditService,
  type MemberChatSink,
  type MemberWakeRuntime,
  type RuntimeContext,
  type TeamCoordinator,
} from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";
import { createSandbox } from "@aibuddy/sandbox";

import type { DesktopDatabase } from "../db";
import { chatConversation } from "../db/schemas";
import type { DesktopWsHub } from "../ws-hub";

export interface DesktopTeamDeps {
  db: DesktopDatabase;
  chatRepo: ChatRepository;
  creditService: CreditService;
  agentConfigService: AgentConfigService;
  wsHub: DesktopWsHub;
  log: Logger;
}

// A member's chat_message stores ONLY its delivery (the `complete` tool part);
// the full trace lives in the team panel + streams live via `team:member-part`.
const DELIVERY_PART_TYPE = `tool-${TOOL_NAME_COMPLETE}`;
function pickDelivery(parts: unknown[]): unknown[] {
  return parts.filter(
    (p) => typeof p === "object" && p !== null && (p as { type?: unknown }).type === DELIVERY_PART_TYPE,
  );
}

/**
 * Rebuild everything team-execution needs to re-spawn a member stream without a
 * parent context (wake). SQLite host lookup + local sandbox; returns null when
 * the host conversation is gone or the member's agentType no longer resolves.
 */
function buildWakeRuntimeFactory(deps: DesktopTeamDeps, coordinator: TeamCoordinator) {
  return async function buildWakeRuntime(teamId: string, member: TeamMember): Promise<MemberWakeRuntime | null> {
    const team = await coordinator.getTeam(teamId);
    if (!team) return null;

    const convRow = deps.db
      .select({ createdBy: chatConversation.createdBy })
      .from(chatConversation)
      .where(eq(chatConversation.id, team.taskId))
      .get();
    if (!convRow?.createdBy) return null;

    const userId = convRow.createdBy;
    const taskId = team.taskId;
    // Desktop = full ("ultra") capability (single-user BYOK).
    const subagentDefs = await deps.agentConfigService.buildSubagentDefs(userId, "ultra");
    const def = subagentDefs.find((d) => d.type === member.agentType);
    if (!def) {
      deps.log.warn("team.wake_runtime.subagent_def_unavailable", {
        teamId,
        memberId: member.id,
        agentType: member.agentType,
      });
      return null;
    }

    const rootSandbox = createSandbox({ id: taskId });
    await rootSandbox.ensureReady();
    const memberContext = buildMemberContext({ rootSandbox, teamId, member, taskId, userId });
    return { memberContext, def };
  };
}

/**
 * Member → chat-timeline sink: projects a member's delivery into the host
 * conversation as a chat message (message:new snapshot → message:updated →
 * message:done), so members read as channel participants. Mirrors the server.
 */
function createMemberChatSinkFactory(
  deps: DesktopTeamDeps,
): (convId: string, member: { id: string; name: string; agentType: string }) => MemberChatSink {
  return (convId, member) => {
    const senderId = member.id;
    let messageId: string | null = null;
    let chain: Promise<void> = Promise.resolve();

    return {
      snapshot(parts) {
        if (parts.length === 0) return;
        const delivery = pickDelivery(parts);
        chain = chain
          .then(async () => {
            if (!messageId) {
              const created = await deps.chatRepo.createAgentMessage(convId, senderId);
              messageId = created.id;
              deps.wsHub.broadcast(convId, {
                type: "message:new",
                conversationId: convId,
                streamMode: "snapshot",
                message: {
                  id: messageId,
                  senderType: "agent",
                  senderId,
                  parts: delivery,
                  status: "streaming",
                  createdAt: created.createdAt,
                },
              });
            }
            deps.wsHub.broadcast(convId, {
              type: "message:updated",
              conversationId: convId,
              messageId,
              parts: delivery,
            });
          })
          .catch((err) => {
            deps.log.error("team.member_chat_sink.snapshot_failed", {
              convId,
              member: member.name,
              err: err instanceof Error ? err.message : String(err),
            });
          });
      },
      async end(parts, status) {
        await chain;
        if (!messageId) return;
        const delivery = pickDelivery(parts);
        await deps.chatRepo.finalizeAgentMessage(messageId, convId, senderId, delivery, status);
        deps.wsHub.broadcast(convId, {
          type: "message:done",
          conversationId: convId,
          messageId,
          parts: delivery,
          status,
        });
      },
    };
  };
}

export interface DesktopTeamSubsystem {
  /** RunChatTurnDeps.setupTeamContext — enables team behavior for a lead turn. */
  setupTeamContext: (context: RuntimeContext, toolKeys: readonly string[], coordinatorAgentId?: string) => void;
  /** Eagerly register team services (call once at init so the wake router can attach). */
  ensureRegistered: () => void;
}

export function createDesktopTeamSubsystem(deps: DesktopTeamDeps): DesktopTeamSubsystem {
  function ensureRegistered(): void {
    if (teamServicesRegistry.has()) return;

    const repo = createInMemoryTeamRepository();
    const bus = createInMemoryTeamEventBus();
    const coordinator = createTeamCoordinator(repo, bus);
    const execution = createTeamExecutionService({
      coordinator,
      creditService: deps.creditService,
      buildWakeRuntime: buildWakeRuntimeFactory(deps, coordinator),
      broadcastMemberPart: ({ convId, teamId, memberId, parts }) =>
        deps.wsHub.broadcast(convId, { type: "team:member-part", teamId, memberId, parts }),
      memberChatSink: createMemberChatSinkFactory(deps),
      // No wakeLocker — single process; the default in-memory locker serializes fine.
    });
    teamServicesRegistry.register({ coordinator, execution, bus });
    deps.log.info("team.services.initialized");
  }

  return {
    ensureRegistered,
    setupTeamContext(context, toolKeys, coordinatorAgentId) {
      if (!toolKeys.includes(TOOL_NAME_TEAM)) return;
      ensureRegistered();
      context.team = { coordinatorAgentId };
    },
  };
}
