/**
 * Team Execution Service — manages concurrent member agent streams.
 *
 * Completely independent from TaskOrchestrator. Reuses only the low-level
 * primitives: createAgent, ZapvolContext, createScopedSandbox.
 *
 * Lifecycle:
 * 1. Lead agent calls spawn_team → team.tool calls execution.launchMember()
 * 2. Each member gets its own scoped sandbox, ZapvolContext, and agent stream
 * 3. Members run concurrently, consuming messages via prepareStep
 * 4. On completion or dissolution, streams are stopped and cleaned up
 *
 * This service is stateless — all state lives in TeamCoordinator (DB-backed).
 * It only tracks active AbortControllers for running member streams.
 */

import path from "path";
import type { LanguageModelUsage, PrepareStepFunction, ToolSet } from "ai";

import { DataPartEvent } from "@zapvol/common";
import type { TeamMember } from "@zapvol/common";
import { TEAM_MEMBER_EXCLUDED_TOOLS } from "@zapvol/common/ai/constants";

import { zapvolContextSchema, type ZapvolContext } from "../agent/context";
import { createAgent } from "../agent/create-agent";
import type { SubagentDefinition } from "../agent/types";
import { createScopedSandbox } from "../infra/sandbox";
import { noopLogger, type Logger } from "../logger";
import type { TeamCoordinatorInstance } from "./team-coordinator";

/**
 * Callback interface injected into context.team.execution so the team tool
 * can launch/stop member streams without depending on this module directly.
 */
export interface TeamExecutionCallback {
  launchMember(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    initialPrompt: string,
    parentContext: ZapvolContext,
  ): Promise<void>;
  stopAllMembers(teamId: string): Promise<void>;
}

export function createTeamExecutionService(coordinator: TeamCoordinatorInstance, log: Logger) {
  /**
   * Active member streams: teamId → memberId → AbortController.
   * Used for stopping members on dissolution.
   */
  const activeStreams = new Map<string, Map<string, AbortController>>();

  /**
   * Push a team state update to the client via TOOL_STREAM with kind:"team".
   * The spawn_team card's toolCallId is used for routing; if unknown, uses teamId as fallback.
   */
  function pushTeamEvent(
    parentContext: ZapvolContext,
    toolCallId: string,
    data: { teamId: string; type: "member" | "task" | "full"; [key: string]: unknown },
  ) {
    parentContext.writeTransient(DataPartEvent.TOOL_STREAM, {
      toolCallId,
      chunk: { kind: "team" as const, type: "update" as const, data },
    });
  }

  function getTeamStreams(teamId: string): Map<string, AbortController> {
    let streams = activeStreams.get(teamId);
    if (!streams) {
      streams = new Map();
      activeStreams.set(teamId, streams);
    }
    return streams;
  }

  /**
   * Build a prepareStep hook that injects incoming messages as system reminders.
   * This is the mechanism by which team members "receive" messages — before each
   * LLM call, we check the mailbox and inject any new messages.
   */
  function buildMemberPrepareStep(
    teamId: string,
    memberId: string,
    memberContext: ZapvolContext,
  ): PrepareStepFunction<ToolSet> {
    return async () => {
      // 1. Consume pending messages
      const messages = await coordinator.consumeMessages(teamId, memberId);

      // 2. Check for newly claimable tasks
      const claimable = await coordinator.getClaimableTasks(teamId);
      const myClaimable = claimable.filter((t) => !t.assignedTo || t.assignedTo === memberId);

      // 3. Build reminder text
      const parts: string[] = [];

      if (messages.length > 0) {
        parts.push("## Incoming Team Messages\n");
        for (const msg of messages) {
          const sender = msg.from === "system" ? "System" : msg.from;
          parts.push(`**From ${sender}:** ${msg.content}`);
        }
      }

      if (myClaimable.length > 0) {
        parts.push("\n## Available Tasks\n");
        parts.push("The following tasks are now claimable:");
        for (const task of myClaimable) {
          parts.push(`- **${task.id}**: ${task.title} — ${task.description.slice(0, 200)}`);
        }
      }

      if (parts.length > 0) {
        memberContext.addReminder(parts.join("\n"));
      }

      return {};
    };
  }

  /**
   * Run a single member agent stream. Async — fire-and-forget from the caller's
   * perspective. Updates member status in coordinator on completion/error.
   */
  async function runMemberStream(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    initialPrompt: string,
    parentContext: ZapvolContext,
  ): Promise<void> {
    const abortController = new AbortController();
    getTeamStreams(teamId).set(member.id, abortController);

    // Scope the member into .team/{teamId}/{memberName}/
    const scopePrefix = path.posix.join(".team", teamId, member.name);
    const scopedSandbox = createScopedSandbox(parentContext.sandbox, scopePrefix);

    const memberContext = zapvolContextSchema.parse({
      taskId: parentContext.taskId,
      userId: parentContext.userId,
      sandbox: scopedSandbox,
      workspace: scopedSandbox.workspace,
      timezone: parentContext.timezone,
      // Only identity — coordinator/execution come from team-registry at use site.
      team: { memberId: member.id, teamId },
      // Propagate cross-cutting services so member tools that depend on them work.
      kanbanService: parentContext.kanbanService,
    });

    // Filter tools: exclude Lead-only + task + user interaction tools, ensure "team" is present
    const memberToolKeys = [
      ...def.toolKeys.filter((key) => !TEAM_MEMBER_EXCLUDED_TOOLS.has(key)),
      ...(!def.toolKeys.includes("team") ? ["team"] : []),
    ];

    // Resolve a stable toolCallId for routing events to the spawn_team card
    const spawnToolCallId = parentContext.team?.spawnToolCallId ?? `team-${teamId}`;

    try {
      await coordinator.updateMemberStatus(member.id, "running");
      pushTeamEvent(parentContext, spawnToolCallId, {
        teamId,
        type: "member",
        memberId: member.id,
        memberState: { status: "running" },
      });

      const agent = await createAgent({
        type: def.type,
        kind: "team-member",
        modelId: def.modelId,
        maxSteps: def.maxSteps * 3, // Team members run longer than subagents
        stopConditions: def.stopConditions,
        toolKeys: memberToolKeys,
        agentInstructions: def.instructions,
        context: memberContext,
        prepareStep: buildMemberPrepareStep(teamId, member.id, memberContext),
        logger: noopLogger,
      });

      const stream = await agent.stream({
        messages: [{ role: "user", content: initialPrompt }],
        abortSignal: abortController.signal,
      });

      // Consume stream (member runs until exhausted or stopped)
      const uiStream = stream.toUIMessageStream();
      for await (const _part of uiStream) {
        // Forward progress to parent client if needed in the future.
        // For now, member output is consumed and tracked via coordinator.
      }

      const totalUsage = await stream.totalUsage;
      const steps = await stream.steps;

      // Record execution for billing
      parentContext.subagentExecutions.push({
        def,
        toolCallId: `team-${teamId}-${member.id}`,
        description: `Team member: ${member.name}`,
        steps: steps.length,
        usage: totalUsage,
        status: "completed",
        startedAt: member.createdAt,
        completedAt: Date.now(),
      });

      await coordinator.updateMemberStatus(member.id, "completed");
      pushTeamEvent(parentContext, spawnToolCallId, {
        teamId,
        type: "member",
        memberId: member.id,
        memberState: { status: "completed" },
      });
      log.info("team.member.completed", { teamId, memberId: member.id, name: member.name, steps: steps.length });
    } catch (error) {
      const status = abortController.signal.aborted ? "completed" : "error";
      await coordinator.updateMemberStatus(member.id, status);
      pushTeamEvent(parentContext, spawnToolCallId, {
        teamId,
        type: "member",
        memberId: member.id,
        memberState: { status },
      });

      parentContext.subagentExecutions.push({
        def,
        toolCallId: `team-${teamId}-${member.id}`,
        description: `Team member: ${member.name}`,
        steps: 0,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } as LanguageModelUsage,
        status: status === "completed" ? "completed" : "error",
        startedAt: member.createdAt,
        completedAt: Date.now(),
      });

      if (!abortController.signal.aborted) {
        log.error("team.member.error", {
          teamId,
          memberId: member.id,
          name: member.name,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      const streams = activeStreams.get(teamId);
      if (streams) {
        streams.delete(member.id);
        if (streams.size === 0) activeStreams.delete(teamId);
      }
    }
  }

  // ── Public API (implements TeamExecutionCallback) ──

  const service: TeamExecutionCallback & {
    getActiveTeamCount(): number;
    getActiveMemberCount(teamId: string): number;
  } = {
    async launchMember(
      teamId: string,
      member: TeamMember,
      def: SubagentDefinition,
      initialPrompt: string,
      parentContext: ZapvolContext,
    ): Promise<void> {
      // Fire-and-forget — stream runs concurrently
      void runMemberStream(teamId, member, def, initialPrompt, parentContext);
    },

    async stopAllMembers(teamId: string): Promise<void> {
      const streams = activeStreams.get(teamId);
      if (!streams) return;

      for (const [memberId, controller] of streams) {
        log.info("team.member.stopping", { teamId, memberId });
        controller.abort();
      }

      // Wait briefly for cleanup
      await new Promise((resolve) => setTimeout(resolve, 100));
    },

    getActiveTeamCount(): number {
      return activeStreams.size;
    },

    getActiveMemberCount(teamId: string): number {
      return activeStreams.get(teamId)?.size ?? 0;
    },
  };

  return service;
}

export type TeamExecutionServiceInstance = ReturnType<typeof createTeamExecutionService>;
