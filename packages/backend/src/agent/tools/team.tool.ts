/**
 * Agent Team tool — multi-agent collaboration.
 *
 * Config key: "team"
 * Tool names: spawn_team, dissolve_team, team_status, create_team_task,
 *             send_team_message, claim_task, complete_team_task
 *
 * The tool set exposed depends on context:
 * - Main agent (Lead): spawn_team, dissolve_team, team_status,
 *   create_team_task, send_team_message
 * - Team member: claim_task, complete_team_task, send_team_message
 *
 * The TeamCoordinator handles all state management; this file only
 * creates the AI SDK tool wrappers that bridge LLM calls to the coordinator.
 *
 * Team execution (spawning member agent streams) is NOT handled here —
 * that's the responsibility of TeamExecutionService, looked up from the
 * process-wide team-registry alongside the coordinator.
 */

import { tool, zodSchema } from "ai";

import type { CompactResult, ServerToolConfig } from "@zapvol/common";
import {
  TOOL_NAME_CLAIM_TASK,
  TOOL_NAME_COMPLETE_TEAM_TASK,
  TOOL_NAME_CREATE_TEAM_TASK,
  TOOL_NAME_DISSOLVE_TEAM,
  TOOL_NAME_SEND_TEAM_MESSAGE,
  TOOL_NAME_SPAWN_TEAM,
  TOOL_NAME_TEAM,
  TOOL_NAME_TEAM_STATUS,
} from "@zapvol/common/ai/constants";
import {
  claimTaskInputSchema,
  completeTeamTaskInputSchema,
  createTeamTaskInputSchema,
  dissolveTeamInputSchema,
  sendTeamMessageInputSchema,
  spawnTeamInputSchema,
  teamStatusInputSchema,
  type ClaimTaskInput,
  type ClaimTaskOutput,
  type CompleteTeamTaskInput,
  type CompleteTeamTaskOutput,
  type CreateTeamTaskInput,
  type CreateTeamTaskOutput,
  type DissolveTeamInput,
  type DissolveTeamOutput,
  type SendTeamMessageInput,
  type SendTeamMessageOutput,
  type SpawnTeamInput,
  type SpawnTeamOutput,
  type TeamStatusInput,
  type TeamStatusOutput,
} from "@zapvol/common/tools/team.tool";

import { teamServicesRegistry } from "../../services/team-registry";
import type { TeamContext, ZapvolContext } from "../context";

function getTeam(ctx: ZapvolContext): TeamContext {
  if (!ctx.team) throw new Error("Team feature not enabled in this context");
  return ctx.team;
}

// ── Prompt (injected for Lead agents that have team capability) ──

const TEAM_TOOL_PROMPT = `### Agent Team: Multi-Agent Collaboration

You have access to Agent Team tools for spawning and coordinating a team of cooperating agents. Use them when a task
benefits from multiple specialized agents working in parallel with coordination.

#### Available Tools

**Lead tools** (you use these to manage the team):
- \`spawn_team\`: Create a team with named members. Each member runs as an independent agent.
- \`create_team_task\`: Add tasks to the shared task list. Tasks can have dependencies.
- \`team_status\`: Check team progress — member statuses, task completion, pending messages.
- \`dissolve_team\`: Clean up when the team's work is done.
- \`send_team_message\`: Send a message to a specific member or broadcast to all.

#### Team Workflow

1. Spawn team with specialized members
2. Create tasks with dependencies (tasks auto-unlock when deps complete)
3. Members autonomously claim and complete tasks
4. Monitor via \`team_status\`, intervene via \`send_team_message\` if needed
5. Synthesize results when all tasks complete
6. Dissolve team

#### When to Use a Team vs. Subagent (\`task\` tool)

| Scenario | Use |
|---|---|
| Independent subtask, no coordination needed | \`task\` tool (subagent) |
| Multiple agents need to share findings or coordinate | Agent Team |
| Complex project with task dependencies | Agent Team |
| Quick, focused, one-shot work | \`task\` tool |

#### Team Design Principles

- **3-5 members is optimal.** More members increase coordination overhead.
- **5-6 tasks per member** maintains productivity.
- **Task dependencies model sequencing.** If task B needs task A's output, set A as a dependency.
- **Pre-assign when roles are clear.** Use \`assignedTo\` to direct tasks to specific members.
- **Messages are for exceptions.** Members should be self-sufficient from their initial prompt.

#### Member Initial Prompt Quality

Each member receives only their initial prompt — no conversation history. Include: Role, Goal, Context, Scope, and how
to coordinate with others via \`send_team_message\`.`;

// ── ServerToolConfig ──

// Placeholder schema for the config key registration (actual tools are dynamic)

export const teamServerConfig: ServerToolConfig<typeof spawnTeamInputSchema, unknown> = {
  name: TOOL_NAME_TEAM,

  prompt: async (context: ZapvolContext) => {
    // Only emit prompt if team feature is enabled and we have subagent defs
    if (!context.team) return "";
    if (context.subagentDefs.length === 0) return "";

    // For team members, emit a simpler prompt about their available tools
    if (context.team.memberId) {
      return `### Team Member Tools

You are a team member. Use these tools to participate:
- \`claim_task\`: Claim an available task from the shared task list
- \`complete_team_task\`: Submit your completed work with summary and file paths
- \`send_team_message\`: Message the lead or other members`;
    }

    // For Lead: full team prompt + agent type descriptions
    const agentDescriptions = context.subagentDefs.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TEAM_TOOL_PROMPT}\n\nAvailable agent types for members:\n${agentDescriptions}`;
  },

  // Team tools produce small outputs individually, but repeated team_status calls
  // and verbose spawn_team inputs (initialPrompt per member) accumulate quickly.
  // Compaction strips large text fields while preserving IDs and status the model needs.
  compact: (toolName, input, output): CompactResult | undefined => {
    const inp = input as Record<string, unknown> | undefined;
    const out = output as Record<string, unknown> | undefined;
    if (!out) return undefined;

    switch (toolName) {
      case TOOL_NAME_SPAWN_TEAM: {
        // Strip initialPrompt from each member (often 200+ words each)
        const members = inp?.members as Array<Record<string, unknown>> | undefined;
        return {
          input: members
            ? { name: inp?.name, members: members.map((m) => ({ name: m.name, agentType: m.agentType })) }
            : undefined,
          output: {
            teamId: out.teamId,
            name: out.name,
            memberCount: (out.members as unknown[])?.length ?? 0,
          },
        };
      }
      case TOOL_NAME_TEAM_STATUS: {
        // Keep summary counts instead of full member/task arrays
        const members = out.members as Array<Record<string, unknown>> | undefined;
        const tasks = out.tasks as Array<Record<string, unknown>> | undefined;
        const errorMembers = members?.filter((m) => m.status === "error").map((m) => m.name) ?? [];
        const tasksByStatus: Record<string, number> = {};
        for (const t of tasks ?? []) {
          const s = t.status as string;
          tasksByStatus[s] = (tasksByStatus[s] ?? 0) + 1;
        }
        return {
          output: {
            teamId: out.teamId,
            status: out.status,
            memberCount: members?.length ?? 0,
            ...(errorMembers.length > 0 && { errorMembers }),
            taskSummary: tasksByStatus,
            pendingMessages: out.pendingMessages,
          },
        };
      }
      case TOOL_NAME_CLAIM_TASK: {
        // Strip description (can be large), keep essentials
        return {
          output: { taskId: out.taskId, title: out.title, status: out.status },
        };
      }
      case TOOL_NAME_CREATE_TEAM_TASK: {
        // Strip description from input
        return {
          input: { teamId: inp?.teamId, title: inp?.title },
          output: out,
        };
      }
      case TOOL_NAME_SEND_TEAM_MESSAGE: {
        // Truncate message content in input
        const content = (inp?.content as string) ?? "";
        return {
          input: {
            teamId: inp?.teamId,
            to: inp?.to,
            content: content.length > 80 ? content.slice(0, 77) + "..." : content,
          },
          output: out,
        };
      }
      default:
        // dissolve_team, complete_team_task — already minimal
        return undefined;
    }
  },

  createTools: async (context: ZapvolContext) => {
    if (!context.team) return {};

    const { coordinator, execution } = teamServicesRegistry.get();
    const tools: Record<string, unknown> = {};
    const memberId = context.team.memberId;
    const teamId = context.team.teamId;

    if (memberId && teamId) {
      // ── Member tools ──

      tools[TOOL_NAME_CLAIM_TASK] = tool({
        description: "Claim an available task from the shared task list. Only claimable tasks can be claimed.",
        inputSchema: zodSchema(claimTaskInputSchema),
        execute: async (input: ClaimTaskInput): Promise<ClaimTaskOutput> => {
          const task = await coordinator.claimTask(input.teamId, input.taskId, memberId);
          return { taskId: task.id, title: task.title, description: task.description, status: "in_progress" };
        },
      });

      tools[TOOL_NAME_COMPLETE_TEAM_TASK] = tool({
        description:
          "Mark a claimed task as complete with a summary of deliverables and file paths. " +
          "Only call this after writing all deliverable files.",
        inputSchema: zodSchema(completeTeamTaskInputSchema),
        execute: async (input: CompleteTeamTaskInput): Promise<CompleteTeamTaskOutput> => {
          const task = await coordinator.completeTask(input.taskId, {
            summary: input.summary,
            artifactPaths: input.artifactPaths,
          });
          return { taskId: task.id, title: task.title, status: "completed" };
        },
      });

      tools[TOOL_NAME_SEND_TEAM_MESSAGE] = tool({
        description: "Send a message to the team lead, another member, or broadcast to all members.",
        inputSchema: zodSchema(sendTeamMessageInputSchema),
        execute: async (input: SendTeamMessageInput): Promise<SendTeamMessageOutput> => {
          const members = await coordinator.listMembers(input.teamId);
          const recipientCount = input.to === "broadcast" ? members.length - 1 : 1;
          await coordinator.sendMessage(input.teamId, memberId, { to: input.to, content: input.content });
          return { delivered: true, recipientCount };
        },
      });
    } else {
      // ── Lead tools ──

      tools[TOOL_NAME_SPAWN_TEAM] = tool({
        description:
          "Create and spawn an Agent Team with specialized members. " +
          "Each member runs as an independent agent with its own context and sandbox.",
        inputSchema: zodSchema(spawnTeamInputSchema),
        execute: async (input: SpawnTeamInput, { experimental_context, toolCallId }): Promise<SpawnTeamOutput> => {
          const ctx = experimental_context as ZapvolContext;
          const teamCtx = getTeam(ctx);

          // Save spawn toolCallId so team-execution can route events to this card
          teamCtx.spawnToolCallId = toolCallId;

          // 1. Create team + register lead as a member (ensures valid fromId for messages)
          const team = await coordinator.createTeam(ctx.taskId, input.name);
          const leadDef = ctx.subagentDefs[0]; // Use first def's modelId for lead record
          await coordinator.spawnMember(
            team.id,
            { name: "Lead", agentType: "lead", initialPrompt: "" },
            leadDef?.modelId ?? "unknown",
            "lead",
          );

          // 2. Spawn each member
          const memberResults: SpawnTeamOutput["members"] = [];
          for (const memberInput of input.members) {
            const def = ctx.getSubagentDef(memberInput.agentType);
            if (!def) {
              const available = ctx.subagentDefs.map((d) => d.type).join(", ");
              throw new Error(`Unknown agent type "${memberInput.agentType}". Available: ${available}`);
            }

            const member = await coordinator.spawnMember(team.id, memberInput, def.modelId);
            memberResults.push({
              id: member.id,
              name: member.name,
              agentType: member.agentType,
              status: member.status,
            });

            // 3. Launch member agent stream (async — does not block)
            void execution.launchMember(team.id, member, def, memberInput.initialPrompt, ctx);
          }

          return { teamId: team.id, name: team.name, members: memberResults };
        },
      });

      tools[TOOL_NAME_DISSOLVE_TEAM] = tool({
        description: "Dissolve a running team. Stops all members and marks the team as completed.",
        inputSchema: zodSchema(dissolveTeamInputSchema),
        execute: async (input: DissolveTeamInput): Promise<DissolveTeamOutput> => {
          // Stop all member streams
          await execution.stopAllMembers(input.teamId);
          // Clean up team state
          await coordinator.dissolveTeam(input.teamId);

          return { teamId: input.teamId, status: "completed" };
        },
      });

      tools[TOOL_NAME_TEAM_STATUS] = tool({
        description:
          "Get the current status of a team — member statuses, task progress, pending messages. " +
          "Use this to monitor team progress and decide when to synthesize results.",
        inputSchema: zodSchema(teamStatusInputSchema),
        execute: async (input: TeamStatusInput): Promise<TeamStatusOutput> => {
          const view = await coordinator.getTeamStatus(input.teamId);

          return {
            teamId: view.team.id,
            name: view.team.name,
            status: view.team.status,
            members: view.members.map((m) => ({
              id: m.id,
              name: m.name,
              status: m.status,
              agentType: m.agentType,
            })),
            tasks: view.tasks.map((t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              assignedTo: t.assignedTo,
              resultSummary: t.result?.summary,
            })),
            pendingMessages: view.pendingMessages,
          };
        },
      });

      tools[TOOL_NAME_CREATE_TEAM_TASK] = tool({
        description:
          "Create a task in the shared task list. Tasks with dependencies are automatically blocked " +
          "until their dependencies complete, then become claimable by members.",
        inputSchema: zodSchema(createTeamTaskInputSchema),
        execute: async (input: CreateTeamTaskInput): Promise<CreateTeamTaskOutput> => {
          const task = await coordinator.createTask(input.teamId, {
            title: input.title,
            description: input.description,
            dependencies: input.dependencies,
            assignedTo: input.assignedTo,
          });
          return { taskId: task.id, title: task.title, status: task.status };
        },
      });

      tools[TOOL_NAME_SEND_TEAM_MESSAGE] = tool({
        description: "Send a message to a team member or broadcast to all members.",
        inputSchema: zodSchema(sendTeamMessageInputSchema),
        execute: async (input: SendTeamMessageInput): Promise<SendTeamMessageOutput> => {
          const members = await coordinator.listMembers(input.teamId);

          // Lead's ID: find the lead member
          const lead = members.find((m) => m.role === "lead");
          const fromId = lead?.id ?? "lead";

          const recipientCount = input.to === "broadcast" ? members.length - 1 : 1;
          await coordinator.sendMessage(input.teamId, fromId, { to: input.to, content: input.content });
          return { delivered: true, recipientCount };
        },
      });
    }

    return tools;
  },
};
