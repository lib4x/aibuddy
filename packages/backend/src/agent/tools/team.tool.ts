/**
 * Agent Team tool — multi-agent collaboration.
 *
 * Config key: "team"
 * Tool names (5, shared by Lead and Member — role enforced inside each execute):
 *   team_create    — Lead creates team + spawns initial members
 *   team_dissolve  — Lead tears down team + aborts member streams
 *   team_task      — write actions: create / claim / complete
 *   team_status    — read team-wide state; Lead long-polls, Member is snapshot-only
 *   team_message   — DM or broadcast
 *
 * The TeamCoordinator handles all state management; this file only
 * creates the AI SDK tool wrappers that bridge LLM calls to the coordinator.
 *
 * Team execution (spawning member agent streams) is NOT handled here —
 * that's the responsibility of TeamExecutionService, looked up from the
 * process-wide team-registry alongside the coordinator.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent } from "@zapvol/common";
import {
  TOOL_NAME_TEAM,
  TOOL_NAME_TEAM_CREATE,
  TOOL_NAME_TEAM_DISSOLVE,
  TOOL_NAME_TEAM_MESSAGE,
  TOOL_NAME_TEAM_STATUS,
  TOOL_NAME_TEAM_TASK,
} from "@zapvol/common/ai/constants";
import {
  teamCreateInputSchema,
  teamDissolveInputSchema,
  teamMessageInputSchema,
  teamStatusInputSchema,
  teamTaskInputSchema,
  type TeamCreateInput,
  type TeamCreateOutput,
  type TeamDissolveInput,
  type TeamDissolveOutput,
  type TeamMessageInput,
  type TeamMessageOutput,
  type TeamStatusInput,
  type TeamStatusOutput,
  type TeamTaskClaimOutput,
  type TeamTaskCompleteOutput,
  type TeamTaskCreateOutput,
  type TeamTaskInput,
  type TeamTaskOutput,
} from "@zapvol/common/tools/team.tool";

import { teamServicesRegistry } from "../../services/team-registry";
import type { TeamContext, ZapvolContext } from "../context";
import type { CompactResult, ServerToolConfig } from "./types";

function getTeam(ctx: ZapvolContext): TeamContext {
  if (!ctx.team) throw new Error("Team feature not enabled in this context");
  return ctx.team;
}

/** Returns true when the calling agent is a team Member (has memberId in context). */
function isMember(teamCtx: TeamContext): boolean {
  return Boolean(teamCtx.memberId);
}

// ── Unified prompt — covers all 4 tools for both Lead and Member ──
//
// The tool block is identical across Lead/Member (cache-stable). What differs
// is the operational emphasis here: Lead reads it as orchestration guidance,
// Member reads it as a claim→complete loop guide. We split into two blocks
// and emit the relevant one based on `context.team.memberId` at prompt time.

const TEAM_TOOL_PROMPT_LEAD = `### Agent Team — Lead Operational Guide

You orchestrate a team of cooperating members. All 5 team tools are available;
some operations throw when invoked from a role they don't apply to (e.g.,
\`team_task action=claim\` from Lead throws because you have no memberId).

#### Lifecycle

1. **Create** — \`team_create({ name, members })\`. For each member choose an
   agent type and write a self-contained \`initialPrompt\`: role, goal,
   context, scope, how to coordinate via \`team_message\`.
2. **Assign** — \`team_task({ action: "create", title, description,
   dependencies?, assignedTo? })\`. \`dependencies\` is the real prerequisite
   graph — the coordinator auto-promotes blocked → claimable when upstream
   tasks complete.
3. **Monitor** — \`team_status({ teamId, waitForChangeMs })\` is a **long-poll**.
   Blocks server-side until any state change (task claim/complete, member
   status, message) or \`waitForChangeMs\` timeout (default 30s). Call ONCE
   after spawn + task creation and let it block; loop only if work isn't done
   when it returns. **Do NOT busy-poll with waitForChangeMs=0** — that burns
   LLM rounds for no information gain.
4. **Synthesize** — once tasks complete, read results and produce the final
   deliverable for the user.
5. **Dissolve** — \`team_dissolve({ teamId })\` cleans up.

#### Sizing

- **3-5 members** matches most multi-angle tasks. 6+ usually means the work
  decomposes badly — reconsider scope.
- **5-6 tasks per member** is a productive load. Many more = micromanaging.
- **Pre-assign tasks** (\`assignedTo\`) when the role is clear; leave
  unassigned (claimable) when you want members to self-select.

#### Member initialPrompt quality

Each member sees ONLY their initial prompt — no conversation history. Include:

- **Role**: what this member specializes in (one line)
- **Goal**: what they should deliver
- **Context**: every fact and constraint they need
- **Scope**: what to include and what to skip

**Do NOT include in \`initialPrompt\`:**

- Custom delivery instructions like "通过 team_message 通知 Lead". The
  framework enforces delivery via \`team_task({ action: "complete", taskId,
  summary, artifactPaths })\` (the member's system prompt teaches this).
  Telling members to use a different channel creates conflicting instructions
  and the member's work gets stranded as a \`failed\` task.
- teamId / memberId / Lead's id — runtime injects these every step.
- "Call this tool with these exact arguments" — let the system prompt drive
  workflow.

#### Task state machine — including \`failed\`

Tasks transition: \`pending → blocked → claimable → in_progress → completed\`,
with a sixth terminal state \`failed\`.

A task becomes \`failed\` when its assignee's stream ends with the task still
open — natural turn-end without \`team_task action=complete\`, maxSteps, abort,
or dissolution. The reconciler records a \`failureReason\` snippet.

**Failed tasks block their downstream — the framework does NOT auto-unblock.**
You must act explicitly: respawn the role with corrected scope, edit
dependencies, or accept the gap.

#### Messaging

\`team_message\` is the live channel. Use for:

- Course corrections from you to a member
- Pulling a member back for follow-up
- Broadcasts when a finding affects everyone

\`to\` accepts a member name, memberId UUID, or "broadcast". Unknown
recipients throw — the error lists known members.`;

const TEAM_TOOL_PROMPT_MEMBER = `### Agent Team — Member Operational Guide

You are a team member. You see the same 5 team tools as the Lead, but most are
no-ops for you (calling \`team_create\` from a member throws). Your loop is:

1. Read your reminder (injected every step) — it lists your open tasks and
   any newly-claimable tasks.
2. If you hold an in_progress task, execute it, then call
   \`team_task({ action: "complete", taskId, summary, artifactPaths })\` with
   absolute paths of files you produced.
3. If a claimable task fits you and you have no open task,
   \`team_task({ action: "claim", teamId, taskId })\`. Claim is atomic — if
   another member beat you to it the call throws and you move on.
4. If you discover something other members need, \`team_message\` them. Use
   names ("Lead", "SecurityReviewer", or "broadcast").
5. If you've finished all your assigned work, return a brief final status
   note (no tool calls) and your turn ends with status \`done\`.

**Never end your turn with an open task** — it auto-fails and blocks
downstream work. If you're blocked, \`team_message\` Lead first, then return.

**\`team_status({ teamId })\`** gives you a snapshot of the team (your
\`waitForChangeMs\` is silently forced to 0 — members don't block on status).
Use it sparingly; your reminder already covers your own work.`;

// ── ServerToolConfig ──

export const teamServerConfig: ServerToolConfig<typeof teamCreateInputSchema, unknown> = {
  name: TOOL_NAME_TEAM,

  prompt: async (context: ZapvolContext) => {
    // Only emit prompt if team feature is enabled and we have subagent defs
    if (!context.team) return "";
    if (context.subagentDefs.length === 0) return "";

    const agentDescriptions = context.subagentDefs.map((d) => `- "${d.type}": ${d.description}`).join("\n");

    if (context.team.memberId) {
      // Member — focused on claim/complete/message loop
      return TEAM_TOOL_PROMPT_MEMBER;
    }
    // Lead — full operational guide + agent type descriptions for spawn
    return `${TEAM_TOOL_PROMPT_LEAD}\n\nAvailable agent types for members:\n${agentDescriptions}`;
  },

  createTools: async (context: ZapvolContext) => {
    if (!context.team) return {};

    const { coordinator, execution } = teamServicesRegistry.get();
    const tools: Record<string, unknown> = {};

    // ── team_create — Lead only ──

    tools[TOOL_NAME_TEAM_CREATE] = tool({
      description:
        "Create and spawn an Agent Team with specialized members. Each member runs as an independent agent " +
        "with its own context and scoped sandbox. **Lead only** — throws if called by a Member.",
      inputSchema: zodSchema(teamCreateInputSchema),
      execute: async (
        input: TeamCreateInput,
        { experimental_context, toolCallId },
      ): Promise<TeamCreateOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);

        if (isMember(teamCtx)) {
          throw new Error(
            "team_create is Lead-only. As a Member you cannot spawn a new team — use team_message to ask the Lead.",
          );
        }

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
        const memberResults: TeamCreateOutput["members"] = [];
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

    // ── team_dissolve — Lead only ──

    tools[TOOL_NAME_TEAM_DISSOLVE] = tool({
      description:
        "Dissolve a running team. Stops all member streams and marks the team as completed. **Lead only** — " +
        "throws if called by a Member.",
      inputSchema: zodSchema(teamDissolveInputSchema),
      execute: async (
        input: TeamDissolveInput,
        { experimental_context },
      ): Promise<TeamDissolveOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);

        if (isMember(teamCtx)) {
          throw new Error(
            "team_dissolve is Lead-only. As a Member you cannot dissolve the team — finish your tasks and let your turn end.",
          );
        }

        // Stop all member streams
        await execution.stopAllMembers(input.teamId);
        // Clean up team state
        await coordinator.dissolveTeam(input.teamId);

        return { teamId: input.teamId, status: "completed" };
      },
    });

    // ── team_task — write operations only: create / claim / complete ──

    tools[TOOL_NAME_TEAM_TASK] = tool({
      description:
        "Team task write operations. `action` discriminator: " +
        "`create` (Lead + Member, with dependencies + optional pre-assignment), " +
        "`claim` (Member only — atomic), " +
        "`complete` (Member only — submit deliverables). " +
        "For reading team state use `team_status`.",
      inputSchema: zodSchema(teamTaskInputSchema),
      execute: async (input: TeamTaskInput, { experimental_context }): Promise<TeamTaskOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);
        const memberId = teamCtx.memberId;

        switch (input.action) {
          case "create": {
            const task = await coordinator.createTask(input.teamId, {
              title: input.title,
              description: input.description,
              dependencies: input.dependencies,
              assignedTo: input.assignedTo,
            });
            const out: TeamTaskCreateOutput = {
              action: "create",
              taskId: task.id,
              title: task.title,
              status: task.status,
            };
            return out;
          }

          case "claim": {
            if (!memberId) {
              throw new Error(
                "team_task action=claim is Member-only. As Lead you don't hold task assignments — use action=create with assignedTo to pre-assign.",
              );
            }
            const task = await coordinator.claimTask(input.teamId, input.taskId, memberId);
            const out: TeamTaskClaimOutput = {
              action: "claim",
              taskId: task.id,
              title: task.title,
              description: task.description,
              status: "in_progress",
            };
            return out;
          }

          case "complete": {
            if (!memberId) {
              throw new Error(
                "team_task action=complete is Member-only. As Lead you don't complete team tasks — they're closed by the assigned member.",
              );
            }
            const task = await coordinator.completeTask(input.taskId, {
              summary: input.summary,
              artifactPaths: input.artifactPaths,
            });
            const out: TeamTaskCompleteOutput = {
              action: "complete",
              taskId: task.id,
              title: task.title,
              status: "completed",
            };
            return out;
          }
        }
      },
    });

    // ── team_status — read team-wide state (Lead long-polls, Member is snapshot-only) ──

    tools[TOOL_NAME_TEAM_STATUS] = tool({
      description:
        "Read team-wide state (members + tasks + pendingMessages). " +
        "Lead may long-poll up to `waitForChangeMs` (default 30s) — blocks server-side until any " +
        "team state change (task claim/complete, member status, message) or timeout. " +
        "Member calls are silently forced to `waitForChangeMs=0` (snapshot only) so they don't " +
        "burn a step waiting on siblings.",
      inputSchema: zodSchema(teamStatusInputSchema),
      execute: async (input: TeamStatusInput, { experimental_context }): Promise<TeamStatusOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);
        const memberId = teamCtx.memberId;

        // Member is forced to snapshot — never blocks a member step waiting
        // for other members. Lead gets the real long-poll behavior.
        const waitMs = memberId ? 0 : input.waitForChangeMs;

        let view;
        if (waitMs > 0) {
          // Heartbeat keeps SSE bytes flowing through CF/Nginx idle timeouts
          // (60-100s). Reuse the team card's existing chunk channel — UI side
          // just sees another team update.
          const HEARTBEAT_MS = 10_000;
          const spawnToolCallId = ctx.team?.spawnToolCallId ?? `team-${input.teamId}`;
          const heartbeat = setInterval(() => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId: spawnToolCallId,
              chunk: {
                kind: "team" as const,
                type: "update" as const,
                data: { teamId: input.teamId, type: "heartbeat", at: Date.now() },
              },
            });
          }, HEARTBEAT_MS);
          try {
            view = await coordinator.waitForChange(input.teamId, waitMs);
          } finally {
            clearInterval(heartbeat);
          }
        } else {
          view = await coordinator.getTeamStatus(input.teamId);
        }

        // Derive a `currentTaskId` per member from the task list, and flip
        // stored `idle` → `working` whenever the member is actively holding
        // a task. Storage only carries spawning/idle/done/failed; `working`
        // is computed at read time so we don't pay a status-write on every
        // claim/complete cycle.
        const inProgressByMember = new Map<string, string>();
        for (const t of view.tasks) {
          if (t.status === "in_progress" && t.assignedTo) {
            inProgressByMember.set(t.assignedTo, t.id);
          }
        }

        return {
          teamId: view.team.id,
          name: view.team.name,
          status: view.team.status,
          members: view.members.map((m) => {
            const currentTaskId = inProgressByMember.get(m.id);
            const status = currentTaskId && m.status === "idle" ? "working" : m.status;
            return {
              id: m.id,
              name: m.name,
              status,
              agentType: m.agentType,
              ...(currentTaskId && { currentTaskId }),
            };
          }),
          tasks: view.tasks.map((t) => ({
            id: t.id,
            title: t.title,
            status: t.status,
            assignedTo: t.assignedTo,
            resultSummary: t.result?.summary,
            ...(t.failureReason && { failureReason: t.failureReason }),
          })),
          pendingMessages: view.pendingMessages,
        };
      },
    });

    // ── team_message — shared (Lead + Member) ──

    tools[TOOL_NAME_TEAM_MESSAGE] = tool({
      description:
        "Send a message to a team member or broadcast to all members. " +
        '`to` accepts a member name (e.g. "Lead", "SecurityReviewer"), a memberId UUID, or "broadcast". ' +
        "Unknown recipients throw a validation error listing known names — do NOT use this tool to " +
        "submit deliverables, use team_task action=complete for that.",
      inputSchema: zodSchema(teamMessageInputSchema),
      execute: async (input: TeamMessageInput, { experimental_context }): Promise<TeamMessageOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);
        const members = await coordinator.listMembers(input.teamId);

        // Sender id: member uses its own memberId; Lead uses the lead member's id.
        let fromId: string;
        if (teamCtx.memberId) {
          fromId = teamCtx.memberId;
        } else {
          const lead = members.find((m) => m.role === "lead");
          fromId = lead?.id ?? "lead";
        }

        const recipientCount = input.to === "broadcast" ? members.length - 1 : 1;
        await coordinator.sendMessage(input.teamId, fromId, { to: input.to, content: input.content });
        return { delivered: true, recipientCount };
      },
    });

    return tools;
  },

  // Team tool outputs vary by tool/action. Compaction strips large text fields
  // while preserving IDs and status the model needs. Failed-member/task data is
  // preserved verbatim because it requires Lead action.
  compact: (toolName, input, output): CompactResult | undefined => {
    const inp = input as Record<string, unknown> | undefined;
    const out = output as Record<string, unknown> | undefined;
    if (!out) return undefined;

    switch (toolName) {
      case TOOL_NAME_TEAM_CREATE: {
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

      case TOOL_NAME_TEAM_TASK: {
        const action = (inp?.action ?? out.action) as "create" | "claim" | "complete" | undefined;
        switch (action) {
          case "create":
            // Strip description (can be large) from input
            return { input: { action: "create", teamId: inp?.teamId, title: inp?.title }, output: out };
          case "claim":
            // Strip description from output (input is already small)
            return {
              output: { action: "claim", taskId: out.taskId, title: out.title, status: out.status },
            };
          case "complete":
            // Already minimal
            return undefined;
          default:
            return undefined;
        }
      }

      case TOOL_NAME_TEAM_STATUS: {
        // Keep summary counts instead of full member/task arrays.
        // Failed members + failed tasks (with reason) are preserved verbatim
        // because they require Lead action — collapsing them to counts loses
        // the actionable signal.
        const members = out.members as Array<Record<string, unknown>> | undefined;
        const tasks = out.tasks as Array<Record<string, unknown>> | undefined;
        const failedMembers = members?.filter((m) => m.status === "failed").map((m) => m.name) ?? [];
        const failedTasks =
          tasks
            ?.filter((t) => t.status === "failed")
            .map((t) => ({ id: t.id, title: t.title, failureReason: t.failureReason })) ?? [];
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
            ...(failedMembers.length > 0 && { failedMembers }),
            taskSummary: tasksByStatus,
            ...(failedTasks.length > 0 && { failedTasks }),
            pendingMessages: out.pendingMessages,
          },
        };
      }

      case TOOL_NAME_TEAM_MESSAGE: {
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
        // team_dissolve — already minimal
        return undefined;
    }
  },
};
