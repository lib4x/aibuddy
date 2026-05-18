/**
 * Agent Team tool — multi-agent collaboration.
 *
 * Config key: "team"
 * Tool names (5, shared by Lead and Member — role enforced inside each execute):
 *   team_create    — Lead creates team + spawns initial members
 *   team_dissolve  — Lead tears down team + aborts member streams
 *   team_task      — write actions: create / claim / complete
 *   team_status    — read a snapshot of team-wide state (snapshot-only on both
 *                    roles; the wake bridge fires the Lead when team events warrant)
 *   team_mail      — DM or broadcast (LLM-facing description still says
 *                    "send a message"; internal data model uses "mail")
 *
 * The TeamCoordinator handles all state management; this file only
 * creates the AI SDK tool wrappers that bridge LLM calls to the coordinator.
 *
 * Team execution (spawning member agent streams) is NOT handled here —
 * that's the responsibility of TeamExecutionService, looked up from the
 * process-wide team-registry alongside the coordinator.
 */

import { tool, zodSchema } from "ai";

import { TEAM_LEAD_MEMBER_NAME, TEAM_MAIL_BROADCAST, TEAM_ROLE_LEAD } from "@zapvol/common";
import {
  TOOL_NAME_TEAM,
  TOOL_NAME_TEAM_CREATE,
  TOOL_NAME_TEAM_DISSOLVE,
  TOOL_NAME_TEAM_MAIL,
  TOOL_NAME_TEAM_STATUS,
  TOOL_NAME_TEAM_TASK,
} from "@zapvol/common/ai/constants";
import {
  teamCreateInputSchema,
  teamDissolveInputSchema,
  teamMailInputSchema,
  teamStatusInputSchema,
  teamTaskInputSchema,
  type TeamCreateInput,
  type TeamCreateOutput,
  type TeamDissolveInput,
  type TeamDissolveOutput,
  type TeamMailInput,
  type TeamMailOutput,
  type TeamStatusInput,
  type TeamStatusOutput,
  type TeamTaskClaimOutput,
  type TeamTaskCompleteOutput,
  type TeamTaskCreateOutput,
  type TeamTaskInput,
  type TeamTaskOutput,
} from "@zapvol/common/tools/team.tool";

import { teamServicesRegistry } from "../../services/team/team-registry";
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

/**
 * Surface the underlying DB driver error to the LLM-facing tool result.
 *
 * Drizzle wraps PG errors as `new Error("Failed query: ...", { cause: pgError })`.
 * The AI SDK tool wrapper only serializes `error.message`, dropping `cause` —
 * so the model and the tool card both see the SQL text and never the real
 * reason ("column does not exist" / "violates foreign-key constraint" / ...).
 * This helper hoists the cause's message and PG SQLSTATE code into the
 * thrown error so the failure is debuggable from the trace alone.
 */
function unwrapDbError(label: string, err: unknown): Error {
  const e = err as { message?: string; cause?: { message?: string; code?: string } };
  const cause = e.cause;
  if (cause?.message) {
    const code = cause.code ? ` [${cause.code}]` : "";
    return new Error(`${label} failed${code}: ${cause.message}`);
  }
  return err instanceof Error ? err : new Error(String(err));
}

// ── Unified prompt — covers all 4 tools for both Lead and Member ──
//
// The tool block is identical across Lead/Member (cache-stable). What differs
// is the operational emphasis here: Lead reads it as orchestration guidance,
// Member reads it as a claim→complete loop guide. We split into two blocks
// and emit the relevant one based on `context.team.memberId` at prompt time.

const TEAM_TOOL_INSTRUCTIONS_LEAD = `### Agent Team — Lead Role

**Wake-driven, not poll-driven.** Tools fast-return. When you've nothing left to express, end the turn — your stream
releases (zero compute) and the system wakes you with a \`[Team Event]\` reminder when a member mails you, completes /
fails a task, or the team dissolves.

**Delivery is structural.** Members deliver only through \`team_task\` action \`complete\` with \`artifactPaths\`. Mail is
coordination, complete is delivery. If an \`initialPrompt\` asks members to "notify me when done", you've broken the
contract — conflicting instructions strand the work as \`failed\`.

**Failed tasks are sticky.** Downstream stays blocked — no auto-unblock. Respond explicitly: respawn with corrected
scope, edit deps, or accept the gap. (Failure happens when a member's stream ends with the task still open — natural
turn-end without \`complete\`, maxSteps, abort, or dissolution.)

**Member context is isolated.** A member sees only its \`initialPrompt\` plus per-step identity reminders — no
conversation history, no view of other members' streams. Pack role + goal + constraints + scope into the prompt itself;
don't dictate tool sequences.

**Dependencies are real prerequisites.** Coordinator auto-promotes blocked → claimable when upstream completes; mails
and task events flow on the same wake channel.

**Delegation prompts must be self-contained.** A member's \`initialPrompt\` is its entire context. Pack role + goal +
file paths + the specific change. If you'd write "based on the other member's findings" or "synthesize what X produced",
synthesis is yours — do it in your thread after their \`complete\` lands, then spawn the next member with the concrete
next step.

**\`team_create\` / \`task\` / \`write_todos\` are not interchangeable.** \`team_create\` = persistent multi-member
coordination with mid-flight mail and real dependency edges. \`task\` = one-shot subagent, fire-and-forget, returns one
artifact set. \`write_todos\` = your own sequential checkpoint list — exactly ONE \`in_progress\` at a time. Never use
multiple \`in_progress\` todos to express parallel work; for parallel work issue concurrent \`task\` calls or spawn a
team.`;

// Note: Member doesn't get a tool-layer instruction block. Everything a Member
// needs to know about team_mail / team_task / team_status — recipients,
// delivery contract, snapshot semantics, claim atomicity, auto-fail on turn-end
// — already lives in TEAM_MEMBER_INSTRUCTIONS (the Member's system prompt).
// A second tool-layer summary here would just duplicate invariants. The Lead
// block below is the only role-specific tool-layer prompt because the Lead has
// no separate team system prompt (it's the host chat agent).

// ── ServerToolConfig ──

export const teamServerConfig: ServerToolConfig<typeof teamCreateInputSchema, unknown> = {
  name: TOOL_NAME_TEAM,

  prompt: async (context: ZapvolContext) => {
    // Only emit prompt if team feature is enabled and we have subagent defs
    if (!context.team) return "";
    if (context.toolDeps.subagentDefs.length === 0) return "";

    // Member already gets TEAM_MEMBER_INSTRUCTIONS as its system prompt;
    // adding a tool-layer summary here just duplicates invariants.
    if (context.team.memberId) return "";

    // Lead has no separate team system prompt — this block is the sole place
    // wake / delivery / failure invariants and spawnable agent types land.
    const agentDescriptions = context.toolDeps.subagentDefs.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TEAM_TOOL_INSTRUCTIONS_LEAD}\n\nAvailable agent types for members:\n${agentDescriptions}`;
  },

  createTools: async (context: ZapvolContext) => {
    if (!context.team) return {};

    const { coordinator, execution, log } = teamServicesRegistry.get();
    const tools: Record<string, unknown> = {};

    // ── team_create — Lead only ──

    tools[TOOL_NAME_TEAM_CREATE] = tool({
      description:
        "Create and spawn an Agent Team. Each `members[]` entry needs `name`, `agentType`, `title` " +
        "(short label for the auto-created task), and `initialPrompt` (full work brief). One `team_task` " +
        "is auto-created per member with status=in_progress and assignedTo=that member — you do NOT need " +
        "to call `team_task action=create` after this for the initial workload. Each member runs in its own " +
        "context + scoped sandbox. **Lead only** — throws if called by a Member.\n\n" +
        "## When to reach for `team_create` over repeated `task` calls\n\n" +
        "If you'd otherwise issue 3+ `task` calls on the same subject (multi-angle review, multi-stage analysis, " +
        "parallel design exploration), spawn a team instead. Persistent coordination saves the fan-out/collect/" +
        "re-prompt cycle and lets specialists react to each other's findings via `team_mail`.\n\n" +
        "Concrete triggers:\n" +
        '- "review module X for security, performance, and tests" → 3 reviewers\n' +
        '- "design system with DB / API / frontend layers" → 3 designers + synthesis\n' +
        '- "research → evaluate → write" → 3 staged roles with dependencies\n' +
        '- "implement + review + test loop" → coordinated pair-programming pattern',
      inputSchema: zodSchema(teamCreateInputSchema),
      execute: async (input: TeamCreateInput, { experimental_context, toolCallId }): Promise<TeamCreateOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);

        if (isMember(teamCtx)) {
          throw new Error(
            "team_create is Lead-only. As a Member you cannot spawn a new team — use team_mail to ask the Lead.",
          );
        }

        // Pre-validate every member's agentType before any DB write or stream
        // launch. Validating mid-loop strands the team half-built and blocks
        // retry via createTeam's "task already has an active team" guard.
        const plan = input.members.map((memberInput) => {
          const def = ctx.getSubagentDef(memberInput.agentType);
          if (!def) {
            const available = ctx.toolDeps.subagentDefs.map((d) => d.type).join(", ");
            throw new Error(`Unknown agent type "${memberInput.agentType}". Available: ${available}`);
          }
          return { memberInput, def };
        });

        // 1. Create the team row. Unwrap DB driver errors so the LLM-facing
        // result carries the real reason instead of "Failed query: ...".
        let team;
        try {
          team = await coordinator.createTeam(ctx.taskId, input.name, teamCtx.leadAgentId);
        } catch (err) {
          throw unwrapDbError("team_create", err);
        }

        // From here on the team row exists. Any subsequent throw must dissolve
        // the team — otherwise the active-team guard locks every retry until
        // someone manually deletes the row.
        try {
          teamCtx.spawnToolCallId = toolCallId;

          // 2. Register the Lead as a member (ensures valid fromId for mail).
          // leadDef reuse: the Lead's "model" is bookkeeping only; its actual
          // stream is the parent chat agent. Picks first subagentDef as a stand-in.
          const leadDef = ctx.toolDeps.subagentDefs[0];
          const leadMember = await coordinator.spawnMember(
            team.id,
            { name: TEAM_LEAD_MEMBER_NAME, agentType: TEAM_ROLE_LEAD, initialPrompt: "" },
            leadDef?.modelId ?? "unknown",
            TEAM_ROLE_LEAD,
          );
          // Lead has no team-execution stream — its row's default "spawning"
          // status never gets cleared by the normal lifecycle. Set to "idle"
          // so team_status doesn't show "Lead: spawning" forever and mislead
          // the LLM into polling for a state change that won't happen.
          await coordinator.updateMemberStatus(team.id, leadMember.id, "idle");

          // 3. Spawn each member + auto-create one in_progress team_task per
          // member (assignedTo=member.id, no deps → preAssignedReady path in
          // repo sets status to "in_progress" directly). Closes the lifecycle:
          // member sees task in its prepareStep reminder → does work → calls
          // team_task action=complete → emits task_completed → wakes Lead.
          // Without this, team_create would just spawn streams with prompts
          // and never produce any team_task event for Lead to react to.
          const memberResults: TeamCreateOutput["members"] = [];
          for (const { memberInput, def } of plan) {
            const member = await coordinator.spawnMember(team.id, memberInput, def.modelId);
            const task = await coordinator.createTask(team.id, {
              title: memberInput.title,
              prompt: memberInput.initialPrompt,
              assignedTo: member.id,
              dependencies: [],
            });

            memberResults.push({
              id: member.id,
              name: member.name,
              agentType: member.agentType,
              status: member.status,
              taskId: task.id,
              taskTitle: task.title,
            });

            // Fire-and-forget; .catch surfaces silent rejections so a stuck
            // member is visible in logs instead of waiting forever in spawning.
            execution.launchMember(team.id, member, def, memberInput.initialPrompt, ctx).catch((err) => {
              log.error(
                "team.member.launch_failed",
                { teamId: team.id, memberId: member.id, err },
                "Member stream launch rejected — member stuck in spawning",
              );
            });
          }

          return { teamId: team.id, name: team.name, members: memberResults };
        } catch (err) {
          // Compensating cleanup. Best-effort: surface the original error,
          // but log if cleanup also fails so the lock is visible in trace.
          try {
            await coordinator.dissolveTeam(team.id);
          } catch (cleanupErr) {
            log.error(
              "team.create.cleanup_failed",
              { teamId: team.id, cleanupErr },
              "Failed to dissolve partially-created team — task may be locked until row is deleted",
            );
          }
          throw err;
        }
      },
    });

    // ── team_dissolve — Lead only ──

    tools[TOOL_NAME_TEAM_DISSOLVE] = tool({
      description:
        "Dissolve a running team. Stops all member streams and marks the team as completed. **Lead only** — " +
        "throws if called by a Member.",
      inputSchema: zodSchema(teamDissolveInputSchema),
      execute: async (input: TeamDissolveInput, { experimental_context }): Promise<TeamDissolveOutput> => {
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
        "`create` — add an EXTRA task beyond the initial spawn (mid-execution scope additions or follow-up work; " +
        "Lead + Member; supports `dependencies` and optional `assignedTo`), " +
        "`claim` (Member only — atomic), " +
        "`complete` (Member only — submit deliverables). " +
        "Note: team_create already creates one task per member; do not re-create those. " +
        "For reading team state use `team_status`.",
      inputSchema: zodSchema(teamTaskInputSchema),
      execute: async (input: TeamTaskInput, { experimental_context }): Promise<TeamTaskOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);
        const memberId = teamCtx.memberId;

        // The schema is a flat object (no z.discriminatedUnion at root —
        // Anthropic API rejects that shape). Per-action required-field
        // validation lives here instead.
        switch (input.action) {
          case "create": {
            if (!input.teamId) throw new Error("team_task action=create requires `teamId`.");
            if (!input.title) throw new Error("team_task action=create requires `title`.");
            if (!input.prompt) throw new Error("team_task action=create requires `prompt`.");
            const task = await coordinator.createTask(input.teamId, {
              title: input.title,
              prompt: input.prompt,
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
            if (!input.teamId) throw new Error("team_task action=claim requires `teamId`.");
            if (!input.taskId) throw new Error("team_task action=claim requires `taskId`.");
            const task = await coordinator.claimTask(input.teamId, input.taskId, memberId);
            const out: TeamTaskClaimOutput = {
              action: "claim",
              taskId: task.id,
              title: task.title,
              prompt: task.prompt,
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
            if (!input.taskId) throw new Error("team_task action=complete requires `taskId`.");
            if (!input.summary) throw new Error("team_task action=complete requires `summary`.");
            if (!input.artifactPaths) {
              throw new Error("team_task action=complete requires `artifactPaths`.");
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

    // ── team_status — read team-wide state (snapshot-only on both roles) ──

    tools[TOOL_NAME_TEAM_STATUS] = tool({
      description:
        "Read a snapshot of team-wide state (members + tasks + pendingMessages). " +
        "Returns immediately. The system wakes you with a [Team Event] reminder when a member " +
        "sends a message, completes a task, fails a task, or the team dissolves — use this tool " +
        "to check state after a wake, NOT to poll inside a single turn. **Hard limit: one call " +
        "per run.** A second call in the same run throws — the snapshot is byte-identical until " +
        "the next [Team Event] wake.",
      inputSchema: zodSchema(teamStatusInputSchema),
      execute: async (input: TeamStatusInput, { experimental_context }): Promise<TeamStatusOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);

        // Hard cap: AI SDK can keep iterating tool calls until `stopWhen`
        // fires. Without this throw a confused Lead will sit in a tight
        // `team_status` loop (observed: 30+ identical calls in one wake turn).
        // The error message is the only signal strong enough to break out.
        const callIndex = (teamCtx.statusCallsThisRun ?? 0) + 1;
        teamCtx.statusCallsThisRun = callIndex;
        if (callIndex > 1) {
          throw new Error(
            "team_status already called this run — the snapshot is identical until you receive the next [Team Event] wake reminder. " +
              "Take action via team_mail / team_task, or end your turn; the system will wake you on the next event.",
          );
        }

        const view = await coordinator.getTeamStatus(input.teamId);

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
          // LLM-facing field stays "pendingMessages" — internal data model
          // uses "mail" but the tool surface keeps the more natural term.
          pendingMessages: view.pendingMails,
        };
      },
    });

    // ── team_mail — shared (Lead + Member) ──

    tools[TOOL_NAME_TEAM_MAIL] = tool({
      description:
        "Send a message to a team member or broadcast to all members. " +
        '`to` accepts a member name (e.g. "Lead", "SecurityReviewer"), a memberId UUID, or "broadcast". ' +
        "Unknown recipients throw a validation error listing known names — do NOT use this tool to " +
        "submit deliverables, use team_task action=complete for that.",
      inputSchema: zodSchema(teamMailInputSchema),
      execute: async (input: TeamMailInput, { experimental_context }): Promise<TeamMailOutput> => {
        const ctx = experimental_context as ZapvolContext;
        const teamCtx = getTeam(ctx);
        const members = await coordinator.listMembers(input.teamId);

        // Sender id: member uses its own memberId; Lead uses the lead member's id.
        let fromId: string;
        if (teamCtx.memberId) {
          fromId = teamCtx.memberId;
        } else {
          const lead = members.find((m) => m.role === TEAM_ROLE_LEAD);
          fromId = lead?.id ?? TEAM_ROLE_LEAD;
        }

        const recipientCount = input.to === TEAM_MAIL_BROADCAST ? members.length - 1 : 1;
        await coordinator.sendMail(input.teamId, fromId, { to: input.to, content: input.content });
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
            // Strip prompt (can be large) from input
            return { input: { action: "create", teamId: inp?.teamId, title: inp?.title }, output: out };
          case "claim":
            // Strip prompt from output (input is already small)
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

      case TOOL_NAME_TEAM_MAIL: {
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
