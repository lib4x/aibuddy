/**
 * Agent Team tool — 5-tool config key implementing the member-centric DAG model.
 *
 * Tools exposed (all 5 visible to both Coordinator and Member; role enforcement in execute):
 *   team_create        — Coordinator declares the entire DAG (members + dependsOn) in one shot
 *   team_dissolve      — Coordinator tears down team
 *   team_replan        — Coordinator's failure recovery: cancel members + add new ones
 *   team_status        — Snapshot of team state (member-centric, no UUIDs)
 *   team_send_message  — Coordinator or Member sends a message (name / "Coordinator" / "broadcast")
 *
 * Design principles (see common/tools/team.tool.ts for the contract):
 *  1. No UUIDs surface to the LLM — Coordinator references everything by member name.
 *  2. No teamId parameter on any tool — framework resolves from ctx (one active team per conversation).
 *  3. DAG declared once; failures recovered by team_replan, not by incremental edits.
 *  4. Member delivery uses the generic `complete` tool (branched on ctx.team?.memberId).
 */

import { zodSchema, type ToolSet } from "ai";

import {
  TEAM_MESSAGE_BROADCAST,
  TEAM_ROLE_COORDINATOR,
  TOOL_NAME_TEAM,
  TOOL_NAME_TEAM_CREATE,
  TOOL_NAME_TEAM_DISSOLVE,
  TOOL_NAME_TEAM_REPLAN,
  TOOL_NAME_TEAM_SEND_MESSAGE,
  TOOL_NAME_TEAM_STATUS,
} from "@aibuddy/common";
// Deep import — schemas + types defined in tools/team.tool.ts are NOT
// re-exported via @aibuddy/common's root index (deliberate: matches the rest
// of the backend tool family which deep-imports e.g. @aibuddy/common/tools/
// filesystem.tool, ask-user-question.tool). Pulling them via root left them
// as `undefined` at runtime → "Cannot use 'in' to search for '_zod' in
// undefined" when AI SDK probed the tool's inputSchema.
import {
  teamCreateInputSchema,
  teamDissolveInputSchema,
  teamReplanInputSchema,
  teamSendMessageInputSchema,
  teamStatusInputSchema,
  type TeamCreateInput,
  type TeamCreateOutput,
  type TeamDissolveInput,
  type TeamDissolveOutput,
  type TeamReplanInput,
  type TeamReplanOutput,
  type TeamSendMessageInput,
  type TeamSendMessageOutput,
  type TeamStatusInput,
  type TeamStatusOutput,
} from "@aibuddy/common/tools/team.tool";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { ServerToolConfig, SubagentDefinition, TeamContext, ToolContext } from "@aibuddy/tool";
import { compacted, defineTool, skipCompaction } from "@aibuddy/tool";

import { validateTaskRevision } from "../../services/team/team-graph";
import { teamServicesRegistry } from "../../services/team/team-registry";
import { buildDelegationBrief } from "../agent-setup";

const log = getLogger("team-tool");

// ──────────────────────────────────────────────────────────────────
// Coordinator-facing constitution. Member instructions live in
// agent/prompts/team-instructions.ts (separate system prompt).
// ──────────────────────────────────────────────────────────────────

const TEAM_COORDINATOR_TOOL_INSTRUCTIONS = `### Agent Team — Coordinator Role

Use member names, never internal IDs, in tool inputs. Names are unique across the team's entire history.

- team_create declares members and their current assignments. Independent members launch after your turn ends;
  dependent members launch only when their prerequisites are delivered. Declare known dependencies, not a speculative
  full workflow. The framework checks names and cycles.
- team_replan adds work, revises delivered work in place, or cancels obsolete/failed branches. Cancellation clears
  unfinished downstream tasks; replacements need new names and explicit dependencies. Existing dependency edges are
  not automatically redirected. Changes apply sequentially, not transactionally; inspect status after an error.
  Revision requires downstream tasks to be delivered or cancelled first.
- team_send_message queues guidance or questions. Running recipients read messages at their next step; idle recipients
  are woken after your turn ends. End your turn when waiting for a response.
- team_status reads current state. At most one call per run prevents polling; concurrent work can change the state.
- team_dissolve stops members and closes the team after delivery or when you decide not to continue.

A task completion normally wakes ready downstream members, not you. You are woken for messages, failures, or when
work quiesces. Continue from the event and available results; do not poll.

Use task for an isolated delegation whose result returns through that tool call. Use team when ongoing messaging,
coordination, or follow-up is useful. Choose based on the work, not a fixed specialist count.`;

// Member-facing tool guidance — the two team tools a member may call (Coordinator-only
// orchestration tools reject members at execute time). HOW to call them lives
// here (self-describing tool layer); WHEN to end a turn / lifecycle stays in the
// TEAM_MEMBER_INSTRUCTIONS system prompt.
const TEAM_MEMBER_TOOL_INSTRUCTIONS = `### Agent Team — Member Role

You're one member of a running team. Two team tools are yours (the Coordinator-only orchestration tools reject you):

**\`team_send_message({ to, content })\`** — your only channel to the rest of the team. Recipients:
- a member name (e.g. \`"SecurityReviewer"\`)
- \`"Coordinator"\` or \`"Lead"\` (both reach the channel lead — your only route to the human user)
- \`"broadcast"\` (every other member; wakes them all — use sparingly)

Messages are fire-and-forget: persisted to the recipient's inbox, delivered on their next step or via wake if idle.
Don't block waiting for a reply in the same turn. Keep each message tight — what the recipient must act on, not your
full reasoning.

**Waiting for an answer** — call team_send_message with wait_for_reply: true. This ends your run and keeps the
logical task unfinished. Save progress and include relevant paths in the question. Do not call complete to wait.
Use a normal message when you can continue working. Only members can set wait_for_reply.

**\`team_status\`** — a live whole-team snapshot, limited to one call per run to prevent polling.`;

// ──────────────────────────────────────────────────────────────────
// Helpers — Resolve team from ctx, cycle / name validation, topo sort
// ──────────────────────────────────────────────────────────────────

interface NewMemberDecl {
  name: string;
  agentType: string;
  title: string;
  prompt: string;
  dependsOn?: string[];
}

function getTeamCtx(ctx: Pick<ToolContext, "team">): TeamContext {
  if (!ctx.team) throw new Error("Team feature not enabled in this context");
  return ctx.team;
}

function isMember(teamCtx: TeamContext): boolean {
  return Boolean(teamCtx.memberId);
}

/**
 * Resolve the single active team for this conversation. Throws if none.
 * Coordinator context: no teamId on ctx — look up by conversation (ctx.taskId).
 * Member context: teamId is already on ctx.
 */
async function resolveTeamId(
  ctx: Pick<ToolContext, "team" | "taskId">,
  coordinator: ReturnType<typeof teamServicesRegistry.get>["coordinator"],
): Promise<string> {
  const teamCtx = getTeamCtx(ctx);
  if (teamCtx.teamId) return teamCtx.teamId;

  const team = await coordinator.getTeamByTaskId(ctx.taskId);
  if (!team) {
    throw AppError.notFound("No active team in this conversation. Call team_create first to spawn one.");
  }
  return team.id;
}

/**
 * Validate + topologically sort a set of member declarations.
 * Returns the order to spawn them in (deps before dependents).
 *
 * `existingNames` — active member names already in the team (replan adds may
 * reference these in dependsOn). For team_create this is empty.
 *
 * Throws AppError.validation on:
 *  - duplicate name within the input
 *  - dependsOn referencing an unknown name (not in input + not in existing)
 *  - cycle
 */
function topoSortAndValidate(decls: NewMemberDecl[], existingNames: Set<string>): NewMemberDecl[] {
  // Duplicate names within input
  const seen = new Set<string>();
  for (const d of decls) {
    if (seen.has(d.name)) {
      throw AppError.validation(`Duplicate member name "${d.name}" in input.`);
    }
    seen.add(d.name);
  }

  // dependsOn refs must resolve to either a sibling in input OR an existing active member
  for (const d of decls) {
    for (const dep of d.dependsOn ?? []) {
      if (!seen.has(dep) && !existingNames.has(dep)) {
        throw AppError.validation(
          `Member "${d.name}" depends on unknown name "${dep}". Must be either another member in this same call ` +
            "or an existing active member.",
        );
      }
      if (dep === d.name) {
        throw AppError.validation(`Member "${d.name}" cannot depend on itself.`);
      }
    }
  }

  // Topological sort over input members only (existing members are already in DB).
  const byName = new Map(decls.map((d) => [d.name, d]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: NewMemberDecl[] = [];

  function visit(name: string, path: string[]): void {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      throw AppError.validation(`Cycle detected in member dependencies: ${[...path, name].join(" → ")}`);
    }
    const d = byName.get(name);
    if (!d) return; // existing member, not in input — already in DB, no recursion
    visiting.add(name);
    for (const dep of d.dependsOn ?? []) {
      visit(dep, [...path, name]);
    }
    visiting.delete(name);
    visited.add(name);
    result.push(d);
  }

  for (const d of decls) visit(d.name, []);
  return result;
}

// ──────────────────────────────────────────────────────────────────
// ServerToolConfig
// ──────────────────────────────────────────────────────────────────

const placeholderInputSchema = teamCreateInputSchema;
type PlaceholderInputSchema = typeof placeholderInputSchema;

export const teamServerConfig: ServerToolConfig<
  PlaceholderInputSchema,
  unknown,
  { subagentDefs?: SubagentDefinition[] }
> = {
  name: TOOL_NAME_TEAM,

  instructions: async (deps) => {
    if (!deps.teamRole) return "";

    // Members get their own tool block (send_message + status). They don't need
    // the agent-type roster — that's a Coordinator concern (choosing whom to spawn).
    if (deps.teamRole === "member") return TEAM_MEMBER_TOOL_INSTRUCTIONS;

    const defs = deps.subagentDefs ?? [];
    if (defs.length === 0) return "";
    const memberDescriptions = defs.map((d) => `- "${d.type}": ${d.description}`).join("\n");
    return `${TEAM_COORDINATOR_TOOL_INSTRUCTIONS}\n\nAvailable agent types for members:\n${memberDescriptions}`;
  },

  createTools: async (deps): Promise<ToolSet> => {
    if (!deps.teamRole) return {};

    const { coordinator, execution } = teamServicesRegistry.get();
    // subagent 定义在**构造期**从 deps 闭包拿(不再经运行期 context) —— 与 task.tool 一致,
    // 让工具运行期看到的 ToolContext 不必背 toolDeps / getSubagentDef。
    const subagentDefs = deps.subagentDefs ?? [];

    const tools: ToolSet = {
      // ══════════════════════════════════════════════════════════
      // team_create — Coordinator-only
      // ══════════════════════════════════════════════════════════

      [TOOL_NAME_TEAM_CREATE]: defineTool({
        description:
          "Create a team and declare the entire DAG in one call. Each member gets a pre-assigned task (its title " +
          "+ prompt). Members without `dependsOn` run in parallel; members with `dependsOn` start blocked and " +
          "auto-claim when their upstream completes. The framework topologically sorts and rejects cycles before " +
          "any spawn. Returns member names + initial work status. **Coordinator only**.\n\n" +
          "Use when delegation improves quality, time, or context management enough to justify coordination. " +
          "Delegate work that is clear now; add or revise assignments with team_replan as needed.",
        inputSchema: zodSchema(teamCreateInputSchema),
        execute: async (input: TeamCreateInput, { toolCallId, context }): Promise<TeamCreateOutput> => {
          const innerCtx = context;
          const teamCtx = getTeamCtx(innerCtx);

          if (isMember(teamCtx)) {
            throw new Error(
              "team_create is Coordinator-only. Members cannot create new teams — use team_send_message to ask the Coordinator.",
            );
          }

          // Pre-validate every agentType
          for (const m of input.members) {
            const def = subagentDefs.find((d) => d.type === m.agentType);
            if (!def) {
              const available = subagentDefs.map((d) => d.type).join(", ");
              throw AppError.validation(`Unknown agentType "${m.agentType}". Available: ${available}`);
            }
          }

          // Topo sort + cycle detection (over input only; team has no existing members yet)
          const order = topoSortAndValidate(input.members, new Set());

          // Create team row
          let team;
          try {
            team = await coordinator.createTeam(innerCtx.taskId, input.name, teamCtx.coordinatorAgentId);
          } catch (err) {
            throw err instanceof Error
              ? new Error(`team_create failed: ${err.message}`)
              : new Error(`team_create failed: ${String(err)}`);
          }

          // Spawn Coordinator row (bookkeeping — so messages have a valid fromId)
          try {
            teamCtx.spawnToolCallId = toolCallId;
            const leadDef = subagentDefs[0];
            const coordinatorMember = await coordinator.spawnMember(
              team.id,
              { name: "Coordinator", agentType: TEAM_ROLE_COORDINATOR, initialPrompt: "" },
              leadDef?.model.id ?? "unknown",
              TEAM_ROLE_COORDINATOR,
            );
            // Coordinator has no team-execution stream; mark idle so status doesn't show "spawning" forever.
            await coordinator.updateMemberStatus(team.id, coordinatorMember.id, "idle");

            // Spawn each declared member in topo order; map name → taskId for dependsOn resolution.
            const nameToTaskId = new Map<string, string>();
            const memberRows: TeamCreateOutput["members"] = [];

            for (const decl of order) {
              const def = subagentDefs.find((d) => d.type === decl.agentType)!;
              // Stamp the team-wide delivery language into the brief once, at its source.
              // Baked into the persisted task prompt (below), it survives wakes and overrides
              // the English scaffolding team-execution wraps around member kickoffs.
              const brief = buildDelegationBrief(decl.prompt, input.output_language);
              const member = await coordinator.spawnMember(
                team.id,
                {
                  name: decl.name,
                  agentType: decl.agentType,
                  initialPrompt: brief,
                },
                def.model.id,
              );

              const depTaskIds = (decl.dependsOn ?? []).map((depName) => {
                const id = nameToTaskId.get(depName);
                if (!id) {
                  throw new Error(
                    `Internal: dependsOn "${depName}" of "${decl.name}" not resolved despite topo sort. ` +
                      "This is a bug.",
                  );
                }
                return id;
              });

              const task = await coordinator.createTask(team.id, {
                title: decl.title,
                prompt: brief,
                assignedTo: member.id,
                dependencies: depTaskIds,
              });
              nameToTaskId.set(decl.name, task.id);

              // Only members whose task can start NOW are launched here. A blocked
              // member is NOT spawned — spawning it just to report "waiting on upstream"
              // and end is pure noise + wasted tokens. Its status is set to idle so the
              // UI reads it as blocked (idle + unmet deps); the wake bridge starts its
              // first run when an upstream completes and its task flips to claimable.
              // Gate on the CREATED task's status (same predicate as team_replan) — a
              // task with unmet deps is `blocked`, a startable one is in_progress/
              // claimable. Keeping the two gates identical avoids the drift that once
              // shipped team_replan without this gate at all.
              const canStartNow = task.status === "in_progress" || task.status === "claimable";

              memberRows.push({
                id: member.id,
                name: member.name,
                agentType: member.agentType,
                status: canStartNow ? member.status : "idle",
                workTitle: task.title,
                workStatus: task.status,
                dependsOn: decl.dependsOn ?? [],
              });

              if (canStartNow) {
                // Defer the stream spawn to the Coordinator's turn commit (see
                // TeamContext.deferredActions): the team + task rows are already
                // written, but the member must not start streaming until the
                // Coordinator has finished its turn. Per-iteration `member`/`def`/
                // `decl` are block-scoped, so each thunk captures its own member.
                (teamCtx.deferredActions ??= []).push(() => {
                  execution.launchMember(team.id, member, def, brief, innerCtx).catch((err) => {
                    log.error(
                      "team.member.launch_failed",
                      { teamId: team.id, memberId: member.id, err },
                      "Member stream launch rejected — member stuck in spawning",
                    );
                  });
                });
              } else {
                await coordinator.updateMemberStatus(team.id, member.id, "idle");
              }
            }

            return {
              teamId: team.id,
              name: team.name,
              intent: input.intent,
              createdAt: team.createdAt,
              members: memberRows,
            };
          } catch (err) {
            // Compensating cleanup. Abort any already-launched member streams
            // before dissolving so they don't keep running against a team
            // that's about to flip to "completed" (and racing reconcile writes).
            try {
              await execution.teardownTeam(team.id);
            } catch (cleanupErr) {
              log.error(
                "team.create.cleanup_failed",
                { teamId: team.id, cleanupErr },
                "Failed to dissolve partially-created team",
              );
            }
            throw err;
          }
        },
      }),

      // ══════════════════════════════════════════════════════════
      // team_dissolve — Coordinator-only
      // ══════════════════════════════════════════════════════════

      [TOOL_NAME_TEAM_DISSOLVE]: defineTool({
        description:
          "Dissolve the active team. Stops all member streams and marks the team completed. Use when work is done " +
          "(write a final summary first) or when failures can't be recovered. **Coordinator only**.",
        inputSchema: zodSchema(teamDissolveInputSchema),
        execute: async (_input: TeamDissolveInput, { context }): Promise<TeamDissolveOutput> => {
          const innerCtx = context;
          const teamCtx = getTeamCtx(innerCtx);

          if (isMember(teamCtx)) {
            throw new Error(
              "team_dissolve is Coordinator-only. Members can't dissolve the team — finish your task and let your turn end.",
            );
          }

          const teamId = await resolveTeamId(innerCtx, coordinator);
          await execution.teardownTeam(teamId);
          return { status: "completed" };
        },
      }),

      // ══════════════════════════════════════════════════════════
      // team_replan — Coordinator-only
      // ══════════════════════════════════════════════════════════

      [TOOL_NAME_TEAM_REPLAN]: defineTool({
        description:
          "Revise or recover team work. `revise` reopens an existing member's delivered logical task with new " +
          "information and wakes the SAME member. `cancel` lists " +
          "member names to remove (their open + downstream tasks are marked cancelled). `add` lists new members " +
          "using the same schema as team_create.members[] (names must be unique across team history). " +
          "Topological sort + cycle detection runs over the combined graph. **Coordinator only**.",
        inputSchema: zodSchema(teamReplanInputSchema),
        execute: async (input: TeamReplanInput, { context }): Promise<TeamReplanOutput> => {
          const innerCtx = context;
          const teamCtx = getTeamCtx(innerCtx);

          if (isMember(teamCtx)) {
            throw new Error("team_replan is Coordinator-only. Members can't replan — message the Coordinator instead.");
          }

          const teamId = await resolveTeamId(innerCtx, coordinator);
          const cancelNames = input.cancel ?? [];
          const addDecls = input.add ?? [];
          const reviseDecls = input.revise ?? [];

          if (cancelNames.length === 0 && addDecls.length === 0 && reviseDecls.length === 0) {
            throw AppError.validation("team_replan requires at least one of `cancel`, `add`, or `revise`.");
          }

          // Validate cancel: every name must currently exist as an active member
          const existingMembers = await coordinator.listMembers(teamId);
          const activeMembersByName = new Map(
            existingMembers
              .filter(
                (m) =>
                  m.status !== "done" &&
                  m.status !== "failed" &&
                  m.status !== "cancelled" &&
                  m.role !== TEAM_ROLE_COORDINATOR,
              )
              .map((m) => [m.name, m]),
          );

          const cancellableMembersByName = new Map(
            existingMembers
              .filter((m) => m.role !== TEAM_ROLE_COORDINATOR && m.status !== "done")
              .map((m) => [m.name, m]),
          );
          for (const name of cancelNames) {
            if (!cancellableMembersByName.has(name)) {
              throw AppError.validation(
                `Cannot cancel "${name}" — no cancellable member with that name. Available: ` +
                  ([...cancellableMembersByName.keys()].join(", ") || "(none)"),
              );
            }
          }

          for (const revision of reviseDecls) {
            if (cancelNames.includes(revision.name)) {
              throw AppError.validation(`Cannot both cancel and revise "${revision.name}" in one replan.`);
            }
            if (!activeMembersByName.has(revision.name)) {
              throw AppError.validation(`Cannot revise "${revision.name}" — not an active member.`);
            }
          }

          // Validate add: agentTypes exist; names not used before
          for (const decl of addDecls) {
            const def = subagentDefs.find((d) => d.type === decl.agentType);
            if (!def) {
              const available = subagentDefs.map((d) => d.type).join(", ");
              throw AppError.validation(`Unknown agentType "${decl.agentType}". Available: ${available}`);
            }
            const used = await coordinator.getMemberByName(teamId, decl.name);
            if (used) {
              throw AppError.validation(
                `Member name "${decl.name}" has already been used in this team. Pick a different name.`,
              );
            }
          }

          // Topo sort over add[], allowing dependsOn to reference active members
          // that survive after the cancel step.
          const survivingActiveNames = new Set([...activeMembersByName.keys()].filter((n) => !cancelNames.includes(n)));
          const order = topoSortAndValidate(addDecls, survivingActiveNames);

          // Validate references against the post-cancel graph before changing any rows.
          const tasksBeforeReplan = await coordinator.listTasks(teamId);
          const removedTaskIds = new Set(
            tasksBeforeReplan
              .filter(
                (task) =>
                  cancelNames.some((name) => cancellableMembersByName.get(name)?.id === task.assignedTo) &&
                  task.status !== "completed",
              )
              .map((task) => task.id),
          );
          let changed = true;
          while (changed) {
            changed = false;
            for (const task of tasksBeforeReplan) {
              if (
                !removedTaskIds.has(task.id) &&
                task.status !== "completed" &&
                task.dependencies.some((id) => removedTaskIds.has(id))
              ) {
                removedTaskIds.add(task.id);
                changed = true;
              }
            }
          }
          const addedNamesSet = new Set(addDecls.map((decl) => decl.name));
          for (const decl of addDecls) {
            for (const name of decl.dependsOn ?? []) {
              if (addedNamesSet.has(name)) continue;
              const member = activeMembersByName.get(name);
              const task = tasksBeforeReplan.find((task) => task.assignedTo === member?.id);
              if (!task || removedTaskIds.has(task.id) || task.status === "failed" || task.status === "cancelled") {
                throw AppError.validation(`Cannot depend on "${name}" after cancellation; add a replacement branch.`);
              }
            }
          }

          // Simulate revisions in call order before cancellation or any other write.
          // Overlapping revisions can invalidate one another; reject the whole
          // request before an unrelated cancellation is applied.
          const revisionSnapshot = tasksBeforeReplan.map((task) => ({
            ...task,
            status: removedTaskIds.has(task.id) ? ("cancelled" as const) : task.status,
          }));
          for (const revision of reviseDecls) {
            const member = activeMembersByName.get(revision.name)!;
            const task = revisionSnapshot.find((candidate) => candidate.assignedTo === member.id);
            if (!task) throw AppError.validation(`Cannot revise "${revision.name}" — member has no logical task.`);
            const downstream = validateTaskRevision(task, revisionSnapshot);
            task.status = "in_progress";
            for (const dependent of downstream) {
              if (dependent.status !== "cancelled") dependent.status = "stale";
            }
          }

          // 1. Cancel (cascade), THEN abort the stream. Order matters:
          //   - cascade first writes member.status = "cancelled" and marks
          //     open + downstream tasks cancelled.
          //   - abort second triggers the stream's catch + finally; the
          //     reconcileMemberExit("aborted") call inside short-circuits
          //     because member.status is already terminal, so it doesn't
          //     overwrite "cancelled" with "failed".
          // Doing it the other way around (abort first) lets the stream's
          // reconcile run with member.status still "idle", flipping the row
          // to "failed" and making the subsequent cascade no-op (its early
          // return treats non-idle as terminal). End result there: member
          // marked failed, downstream NOT cancelled.
          const cancelledMembers: string[] = [];
          for (const name of cancelNames) {
            const m = cancellableMembersByName.get(name)!;
            await coordinator.cancelMemberCascade(teamId, m.id, `Replan by Coordinator`);
            await execution.stopMember(teamId, m.id);
            cancelledMembers.push(name);
          }

          // 2. Reopen delivered logical tasks. The task/member identity remains
          // stable; only its monotonic revision advances. Wake is deferred until
          // the Coordinator turn commits, matching create/add lifecycle ordering.
          const revisedMembers: string[] = [];
          const tasksBeforeAdd = await coordinator.listTasks(teamId);
          for (const revision of reviseDecls) {
            const member = activeMembersByName.get(revision.name)!;
            const task = tasksBeforeAdd.find((candidate) => candidate.assignedTo === member.id);
            if (!task) throw AppError.validation(`Cannot revise "${revision.name}" — member has no logical task.`);
            if (task.status !== "completed") {
              throw AppError.validation(
                `Cannot revise "${revision.name}" — task "${task.title}" is ${task.status}, not completed.`,
              );
            }
            await coordinator.reviseTask(task.id, revision.instruction);
            revisedMembers.push(revision.name);
            (teamCtx.deferredActions ??= []).push(() => {
              execution
                .wakeMember(teamId, member.id, `Revision requested for "${task.title}": ${revision.instruction}`, {
                  mode: "revise",
                })
                .catch((err) => {
                  log.error("team.member.revision_wake_failed", { teamId, memberId: member.id, err });
                });
            });
          }

          // 3. Add (in topo order)
          // For add[].dependsOn pointing to other add[] members, use nameToTaskId.
          // For dependsOn pointing to existing surviving active members, look up the member's in-progress
          // (or any non-terminal) task id from DB.
          const nameToTaskId = new Map<string, string>();
          const addedNames: string[] = [];

          // Pre-resolve existing-member dependsOn → their initial task ids
          const allTasks = await coordinator.listTasks(teamId);
          const existingMemberToTaskId = new Map<string, string>();
          for (const m of activeMembersByName.values()) {
            const t = allTasks.find(
              (tt) =>
                tt.assignedTo === m.id &&
                (tt.status === "in_progress" ||
                  tt.status === "blocked" ||
                  tt.status === "stale" ||
                  tt.status === "claimable" ||
                  tt.status === "pending" ||
                  tt.status === "completed"),
            );
            if (t) existingMemberToTaskId.set(m.name, t.id);
          }

          for (const decl of order) {
            const def = subagentDefs.find((d) => d.type === decl.agentType)!;
            const brief = buildDelegationBrief(decl.prompt, input.output_language);
            const member = await coordinator.spawnMember(
              teamId,
              {
                name: decl.name,
                agentType: decl.agentType,
                initialPrompt: brief,
              },
              def.model.id,
            );

            const depTaskIds: string[] = [];
            for (const depName of decl.dependsOn ?? []) {
              const fromAdd = nameToTaskId.get(depName);
              if (fromAdd) {
                depTaskIds.push(fromAdd);
                continue;
              }
              const fromExisting = existingMemberToTaskId.get(depName);
              if (fromExisting) {
                depTaskIds.push(fromExisting);
                continue;
              }
              throw new Error(`Internal: dependsOn "${depName}" of "${decl.name}" unresolved after validation. Bug.`);
            }

            const task = await coordinator.createTask(teamId, {
              title: decl.title,
              prompt: brief,
              assignedTo: member.id,
              dependencies: depTaskIds,
            });
            nameToTaskId.set(decl.name, task.id);
            addedNames.push(decl.name);

            // Mirror team_create's plan-C gate — the replan bug was the absence of it.
            // createTask ran refreshTaskStatuses and promoted a pre-assigned,
            // dependency-free task to in_progress. A task still `blocked` (deps on
            // another just-added member, or an upstream not yet complete) must NOT be
            // launched: a prematurely-spawned blocked member finds no claimable task,
            // alive-idle-exits without doing its work, and burns its single stream slot
            // — so the legitimate wake (fired when the upstream completes and the task
            // flips claimable) mis-fires and the member ends "finished" having never
            // executed. Leave it idle; the wake bridge starts its first run at the
            // right time (same as never-launched blocked members from team_create).
            const canStartNow = task.status === "in_progress" || task.status === "claimable";
            if (canStartNow) {
              // Same turn-commit deferral as team_create — replacements start only
              // after the Coordinator's replan turn finishes (see deferredActions).
              (teamCtx.deferredActions ??= []).push(() => {
                execution.launchMember(teamId, member, def, brief, innerCtx).catch((err) => {
                  log.error(
                    "team.member.launch_failed",
                    { teamId, memberId: member.id, err },
                    "Member stream launch rejected (replan)",
                  );
                });
              });
            } else {
              await coordinator.updateMemberStatus(teamId, member.id, "idle");
            }
          }

          return { cancelled: cancelledMembers, added: addedNames, revised: revisedMembers };
        },
      }),

      // ══════════════════════════════════════════════════════════
      // team_status — read snapshot (Coordinator + Member; one-call-per-turn cap)
      // ══════════════════════════════════════════════════════════

      [TOOL_NAME_TEAM_STATUS]: defineTool({
        description:
          "Snapshot of the team's current state. Returns immediately. Member-centric: each member has a `work` " +
          "object (current/most-recent task: title, status, dependsOn, summary, artifactPaths, failureReason). " +
          "Call AFTER a [Team Event] wake, NOT to poll inside a single turn. **Hard limit: one call per run.**",
        inputSchema: zodSchema(teamStatusInputSchema),
        execute: async (_input: TeamStatusInput, { context }): Promise<TeamStatusOutput> => {
          const innerCtx = context;
          const teamCtx = getTeamCtx(innerCtx);

          const callIndex = (teamCtx.statusCallsThisRun ?? 0) + 1;
          teamCtx.statusCallsThisRun = callIndex;
          if (callIndex > 1) {
            throw new Error(
              "team_status already called this run — this limit prevents polling; other members may still be changing state. " +
                "Take action via team_send_message / team_replan, or end your turn.",
            );
          }

          const teamId = await resolveTeamId(innerCtx, coordinator);
          const view = await coordinator.getTeamStatus(teamId);

          // Build memberId → name lookup for dependsOn translation (UUID → name)
          const memberIdToName = new Map<string, string>();
          for (const m of view.members) memberIdToName.set(m.id, m.name);

          // Build taskId → ownerName + status lookup for dependsOn translation
          const taskIdToInfo = new Map<string, { ownerName?: string }>();
          for (const t of view.tasks) {
            const ownerName = t.assignedTo ? memberIdToName.get(t.assignedTo) : undefined;
            taskIdToInfo.set(t.id, { ownerName });
          }

          // Group tasks by assignee member to build `work` per member.
          const tasksByMember = new Map<string, typeof view.tasks>();
          for (const t of view.tasks) {
            if (!t.assignedTo) continue;
            const list = tasksByMember.get(t.assignedTo) ?? [];
            list.push(t);
            tasksByMember.set(t.assignedTo, list);
          }

          return {
            teamId,
            name: view.team.name,
            status: view.team.status,
            members: view.members
              .filter((m) => m.role !== TEAM_ROLE_COORDINATOR)
              .map((m) => {
                const myTasks = tasksByMember.get(m.id) ?? [];
                // Pick most-recently-created active task; if none, most-recent terminal.
                const sorted = [...myTasks].sort((a, b) => b.createdAt - a.createdAt);
                const t = sorted[0];

                return {
                  id: m.id,
                  name: m.name,
                  agentType: m.agentType,
                  status: m.status,
                  work: t
                    ? {
                        taskId: t.id,
                        title: t.title,
                        status: t.status,
                        revision: t.revision,
                        revisionInstruction: t.revisionInstruction,
                        dependsOn: t.dependencies
                          .map((depId) => taskIdToInfo.get(depId)?.ownerName)
                          .filter((n): n is string => Boolean(n)),
                        summary: t.result?.summary,
                        artifactPaths: t.result?.artifactPaths,
                        failureReason: t.failureReason,
                      }
                    : undefined,
                };
              }),
            pendingMessages: view.pendingMessages,
          };
        },
      }),

      // ══════════════════════════════════════════════════════════
      // team_send_message — Coordinator or Member
      // ══════════════════════════════════════════════════════════

      [TOOL_NAME_TEAM_SEND_MESSAGE]: defineTool({
        description:
          "Send a message to a member by name (e.g. 'SecurityReviewer'), to 'Coordinator', or 'broadcast' (everyone " +
          "except yourself). Fire-and-forget: persisted to the recipient's inbox, delivered on next prepareStep " +
          "or via wake if they're idle. Members can set wait_for_reply to end this run without completing their task; otherwise continue working.",
        inputSchema: zodSchema(teamSendMessageInputSchema),
        execute: async (input: TeamSendMessageInput, { context }): Promise<TeamSendMessageOutput> => {
          const innerCtx = context;
          const teamCtx = getTeamCtx(innerCtx);
          const teamId = await resolveTeamId(innerCtx, coordinator);

          // Members list resolved once — used for sender id, recipient count, and
          // the from/to role classification that drives the UI's lane color.
          const members = await coordinator.listMembers(teamId);

          // Resolve sender: member uses its own memberId; Coordinator uses its coordinator-member row id.
          // A member run carries teamCtx.memberId; the Coordinator (main chat agent) does not.
          const fromRole: TeamSendMessageOutput["fromRole"] = teamCtx.memberId ? "member" : "coordinator";
          let fromId: string;
          if (teamCtx.memberId) {
            fromId = teamCtx.memberId;
          } else {
            const coordinatorRow = members.find((m) => m.role === TEAM_ROLE_COORDINATOR);
            fromId = coordinatorRow?.id ?? TEAM_ROLE_COORDINATOR;
          }

          if (input.wait_for_reply && !teamCtx.memberId) {
            throw AppError.validation(
              "wait_for_reply is Member-only. Send your message, then end the Coordinator turn.",
            );
          }
          if (
            input.wait_for_reply &&
            members.some(
              (m) => m.id === fromId && (m.id === input.to || m.name.toLowerCase() === input.to.trim().toLowerCase()),
            )
          )
            throw AppError.validation("Cannot wait for a reply from yourself.");
          const isBroadcast = input.to === TEAM_MESSAGE_BROADCAST;
          const recipientCount = isBroadcast ? Math.max(0, members.length - 1) : 1;

          // Write the inbox NOW (a still-running recipient reads it on its next
          // step), but defer the wake-triggering emit to the SENDER's turn commit
          // (see TeamContext.deferredActions). Uniform for Coordinator and member
          // senders: the recipient only *starts* (spawns) after the sender has
          // finished its turn — the Coordinator's flush lives in chat-orchestrator,
          // the member's in runMemberStream. The `message_sent` emit still routes
          // through the bus/wake-bridge dispatcher, so member→Coordinator wakes
          // work without the member side needing chatExecution.
          // (complete / task_completed stays immediate — the deliverable is
          // already written, so downstream handoff shouldn't wait for idle-exit.)
          const msg = await coordinator.sendMessage(
            teamId,
            fromId,
            { to: input.to, content: input.content },
            { emit: false },
          );
          if (input.wait_for_reply) teamCtx.waitingForReply = true;
          const emitTo = isBroadcast ? TEAM_MESSAGE_BROADCAST : msg.to;
          (teamCtx.deferredActions ??= []).push(() => coordinator.notifyMessageSent(teamId, fromId, emitTo));

          // Recipient role from the resolved recipient id (msg.to). member→member =
          // horizontal peer lane; anything with the coordinator = vertical.
          const toRole: TeamSendMessageOutput["toRole"] = isBroadcast
            ? "broadcast"
            : members.find((m) => m.id === msg.to)?.role === TEAM_ROLE_COORDINATOR
              ? "coordinator"
              : "member";

          return { delivered: true, recipientCount, fromRole, toRole };
        },
      }),
    };
    if (deps.teamRole === "member") {
      return {
        [TOOL_NAME_TEAM_STATUS]: tools[TOOL_NAME_TEAM_STATUS]!,
        [TOOL_NAME_TEAM_SEND_MESSAGE]: tools[TOOL_NAME_TEAM_SEND_MESSAGE]!,
      };
    }
    return tools;
  },

  // ──────────────────────────────────────────────────────────────
  // Compaction — strip large text from team_create / team_replan input
  // and from team_status output (keep summary counts + failure flags).
  // ──────────────────────────────────────────────────────────────
  compact: ({ toolName, input, output }) => {
    const inp = input as Record<string, unknown> | undefined;
    const out = output as Record<string, unknown> | undefined;
    if (!out) return skipCompaction;

    switch (toolName) {
      case TOOL_NAME_TEAM_CREATE: {
        const members = inp?.members as Array<Record<string, unknown>> | undefined;
        return compacted({
          input: members
            ? {
                name: inp?.name,
                intent: inp?.intent,
                members: members.map((m) => ({ name: m.name, agentType: m.agentType, dependsOn: m.dependsOn })),
              }
            : undefined,
          output: {
            // teamId + createdAt are kept even though the LLM references members
            // by name (never by teamId): they are the join key + birth time the
            // FRONTEND needs to rehydrate the whole team from the snapshot on a
            // cold-open of a compacted conversation. Dropping teamId made the team
            // unresolvable client-side (roster/DAG gone, members fell back to
            // "Agent"); both fields are tiny and don't defeat compaction.
            teamId: out.teamId,
            name: out.name,
            intent: out.intent,
            createdAt: out.createdAt,
            memberCount: (out.members as unknown[])?.length ?? 0,
          },
        });
      }
      case TOOL_NAME_TEAM_REPLAN: {
        const add = inp?.add as Array<Record<string, unknown>> | undefined;
        return compacted({
          input: {
            cancel: inp?.cancel,
            add: add?.map((m) => ({ name: m.name, agentType: m.agentType, dependsOn: m.dependsOn })),
          },
          output: out,
        });
      }
      case TOOL_NAME_TEAM_STATUS: {
        const members = out.members as Array<Record<string, unknown>> | undefined;
        const failedMembers =
          members?.filter((m) => m.status === "failed" || m.status === "cancelled").map((m) => m.name) ?? [];
        const statusCounts: Record<string, number> = {};
        for (const m of members ?? []) {
          const s = m.status as string;
          statusCounts[s] = (statusCounts[s] ?? 0) + 1;
        }
        return compacted({
          output: {
            name: out.name,
            status: out.status,
            memberCount: members?.length ?? 0,
            statusCounts,
            ...(failedMembers.length > 0 && { failedMembers }),
            pendingMessages: out.pendingMessages,
          },
        });
      }
      case TOOL_NAME_TEAM_SEND_MESSAGE: {
        const content = (inp?.content as string) ?? "";
        return compacted({
          input: {
            to: inp?.to,
            ...(inp?.wait_for_reply === true && { wait_for_reply: true }),
            content: content.length > 80 ? content.slice(0, 77) + "..." : content,
          },
          output: out,
        });
      }
      default:
        return skipCompaction;
    }
  },
};
