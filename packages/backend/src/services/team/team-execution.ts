/**
 * Team Execution Service — manages concurrent member agent streams.
 *
 * Completely independent of TaskOrchestrator. Reuses only the low-level
 * primitives: runAgentLoop, ZapvolContext, createScopedSandbox.
 *
 * Lifecycle:
 * 1. Lead agent calls team_create → team.tool calls execution.launchMember()
 * 2. Each member gets its own scoped sandbox, ZapvolContext, and agent stream
 * 3. Members run concurrently, consuming messages via prepareStep
 * 4. On completion or dissolution, streams are stopped and cleaned up
 *
 * This service is stateless — all state lives in TeamCoordinator (DB-backed).
 * It only tracks active AbortControllers for running member streams.
 */

import path from "path";
import { readUIMessageStream } from "ai";

import { DataPartEvent, TEAM_ROLE_LEAD } from "@zapvol/common";
import type { TeamMember, TeamMemberMessageTrigger } from "@zapvol/common";
import { TEAM_MEMBER_EXCLUDED_TOOLS } from "@zapvol/common/ai/constants";

import { buildKickoffMessage } from "../../agent/build-kickoff-message";
import { zapvolContextSchema, type ZapvolContext } from "../../agent/context";
import { runAgentLoop } from "../../agent/run-agent-loop";
import type { SubagentDefinition } from "../../agent/types";
import { createScopedSandbox } from "../../infra/sandbox";
import { noopLogger, type Logger } from "../../logger";
import type { CreditService } from "../credit-service";
import type { TeamCoordinator } from "./team-coordinator";

/**
 * Everything a single member stream run needs to execute — abstracted away
 * from "where it came from" (parent stream during spawn vs. server-rebuilt
 * during wake). Both code paths produce this and feed it to runMemberStream.
 *
 * Note: userId / taskId live on `memberContext` (set by buildMemberContext);
 * we don't duplicate them at this layer.
 */
export interface MemberRuntimeDeps {
  /** Member's per-call ZapvolContext (sandbox-scoped, team identity set). */
  memberContext: ZapvolContext;
  /** Resolved subagent definition for this member. */
  def: SubagentDefinition;
  /** Stable toolCallId so pushEvent updates land on the same UI card. */
  spawnToolCallId: string;
  /**
   * Push a UI/transient event back to a parent stream consumer. Forwards to
   * parentContext.writeTransient for spawn-driven runs; no-op for wake-driven runs (no parent stream attached).
   */
  pushEvent: (data: { teamId: string; type: "member" | "task" | "full"; [key: string]: unknown }) => void;
}

/**
 * Wake runtime — minimum the server must produce to re-spawn a member stream
 * when the parent stream is gone. The team-execution module doesn't know how
 * to build sandbox / resolve subagent def from DB on its own; the server-side
 * factory bridges that gap.
 */
export interface MemberWakeRuntime {
  memberContext: ZapvolContext;
  def: SubagentDefinition;
}

/**
 * Build a member's ZapvolContext (sandbox-scoped + team identity). Shared
 * between the spawn path (parent stream provides the root sandbox) and the
 * wake path (server-side factory creates a fresh root sandbox). Keeps the
 * scope-prefix convention `.team/{teamId}/{memberName}/` in one place.
 */
export function buildMemberContext(params: {
  rootSandbox: ZapvolContext["sandbox"];
  teamId: string;
  member: TeamMember;
  taskId: string;
  userId: string;
  kanbanService?: ZapvolContext["toolDeps"]["kanbanService"];
  timezone?: string;
}): ZapvolContext {
  const scopePrefix = path.posix.join(".team", params.teamId, params.member.name);
  const scopedSandbox = createScopedSandbox(params.rootSandbox, scopePrefix);
  return zapvolContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: scopedSandbox,
    workspace: scopedSandbox.workspace,
    timezone: params.timezone,
    team: { memberId: params.member.id, teamId: params.teamId },
    toolDeps: {
      kanbanService: params.kanbanService,
    },
  });
}

export type MemberWakeRuntimeFactory = (teamId: string, member: TeamMember) => Promise<MemberWakeRuntime | null>;

export interface TeamExecutionDeps {
  coordinator: TeamCoordinator;
  /**
   * Credit service for billing member execution tokens. Each completed
   * stream is charged to the user that owns the host conversation, with
   * the team_member_message id as the messageId reference (mirroring how
   * chat charges per assistant message).
   */
  creditService: CreditService;
  log: Logger;
  /**
   * Optional server-side factory that produces a MemberWakeRuntime for a
   * given (teamId, member). Required for real wake — when absent,
   * wakeMember is a no-op log. Injected from team-wiring on the server
   * because it needs chat-conversation lookup + agent-config resolution +
   * sandbox factory — none of which backend/ should depend on directly.
   */
  buildWakeRuntime?: MemberWakeRuntimeFactory;
  /**
   * Per-snapshot broadcaster. Receives the latest assembled UIMessagePart[]
   * each throttled tick from readUIMessageStream. The host (apps/server)
   * routes to wsHub so the frontend can render a live per-member feed
   * decoupled from Lead's SSE lifecycle. Absent on platforms without WS
   * (desktop) or when streaming visibility isn't wired.
   */
  broadcastMemberPart?: (event: BroadcastMemberPartEvent) => void;
}

export interface BroadcastMemberPartEvent {
  /** chat_conversation.id for chat-spawned teams (= team.taskId). */
  convId: string;
  teamId: string;
  memberId: string;
  /** Fully-assembled UIMessagePart[] so far — frontend replaces its state. */
  parts: unknown[];
}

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
  /**
   * Wake an idle member by spawning a new stream. Called by team-wake-bridge
   * when a team event targets this specific member (mail addressed to them,
   * broadcast, task_completed for everyone except the closer).
   *
   * Real spawning requires `deps.buildWakeRuntime` to be wired at construction
   * time. Without it (e.g. desktop), wakeMember is a no-op log.
   */
  wakeMember(teamId: string, memberId: string, wakeReason: string): Promise<void>;
  stopAllMembers(teamId: string): Promise<void>;
}

export function createTeamExecutionService(deps: TeamExecutionDeps) {
  const { coordinator, creditService, log, buildWakeRuntime, broadcastMemberPart } = deps;

  /**
   * Charge the user for a member message's token usage. Idempotent via the
   * credit_consumed flag on team_member_message. Errors are logged but do
   * NOT throw — member execution is downstream of the stream end and we
   * don't want billing failures to mask the real outcome.
   */
  async function chargeMemberMessage(
    messageId: string,
    totalTokens: number,
    userId: string,
    taskId: string,
  ): Promise<void> {
    if (totalTokens <= 0) return;
    try {
      await creditService.consume(userId, taskId, messageId, totalTokens);
      await coordinator.markMemberMessageCreditConsumed(messageId);
    } catch (err) {
      log.error("team.member.credit.failed", {
        messageId,
        userId,
        taskId,
        totalTokens,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Active member streams: teamId → memberId → AbortController.
   * Used for stopping members on dissolution.
   */
  const activeStreams = new Map<string, Map<string, AbortController>>();

  /**
   * Push a team state update to the client via TOOL_STREAM with kind:"team".
   * The team_create card's toolCallId is used for routing; if unknown, uses teamId as fallback.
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
   * Build a beforeStep hook that:
   *  - injects member identity (teamId / memberId / yourName / Lead's id) every step.
   *    Without this, the LLM cannot call team tools (they all require teamId) and
   *    falls back to inventing UUIDs that fail with "Team not found".
   *  - injects incoming messages as system reminders (mailbox delivery)
   *  - lists open + newly-claimable tasks
   *  - guards turn-end: if holding open tasks, MUST close; if nothing left, exit cleanly
   *
   * The identity block runs every step so the model can't forget — tests showed
   * static-system-prompt-only members lose teamId by ~5 steps in.
   *
   * 通过 `memberContext.addReminder()` 写入 reminder,runAgentLoop 的 compaction prepareStep 自动
   * 在 cache control 之后追加。不直接改 messages —— 那是 compaction 的 owner。
   */
  function buildMemberBeforeStep(
    teamId: string,
    memberId: string,
    memberName: string,
    leadId: string | undefined,
    memberContext: ZapvolContext,
  ): () => Promise<void> {
    return async () => {
      // 1. Identity (injected every step so the LLM can call team tools
      //    that all require teamId — static system prompts lose it within
      //    ~5 steps without this re-injection).
      //    Note: leadId is hoisted to runMemberStream — Lead doesn't swap
      //    mid-stream in practice. If team composition changes, the next
      //    wake spawns a fresh stream with refreshed leadId.

      // 2. Consume pending mail (member's mailbox)
      const mails = await coordinator.consumeMail(teamId, memberId);

      // 3. Open + claimable tasks
      const [openMine, claimable] = await Promise.all([
        coordinator.listOpenTasksByAssignee(teamId, memberId),
        coordinator.getClaimableTasks(teamId),
      ]);
      const myClaimable = claimable.filter((t) => !t.assignedTo || t.assignedTo === memberId);

      // 4. Build reminder text
      const parts: string[] = [
        "## Your Identity",
        `- teamId: \`${teamId}\``,
        `- yourMemberId: \`${memberId}\``,
        `- yourName: \`${memberName}\``,
        ...(leadId ? [`- leadMemberId: \`${leadId}\` (use this when team_mail to: Lead)`] : []),
        "",
        "Pass `teamId` and `taskId`/`memberId` exactly as shown above to every team tool. " +
          "Do NOT invent UUIDs — they will fail with `Team not found`.",
      ];

      if (mails.length > 0) {
        // LLM-facing prompt keeps "Messages" wording — the inter-member
        // communication is presented as messages even though the internal
        // model now calls them mails.
        parts.push("\n## Incoming Team Messages");
        for (const mail of mails) {
          const sender = mail.from === "system" ? "System" : mail.from;
          parts.push(`**From ${sender}:** ${mail.content}`);
        }
      }

      if (openMine.length > 0) {
        parts.push("\n## Your Open Tasks (already assigned to you)");
        for (const t of openMine) {
          const verb = t.status === "in_progress" ? "execute and complete" : "claim then execute";
          parts.push(`- \`${t.id}\` [${t.status}] — ${verb}: ${t.title}`);
        }
        parts.push(
          "\nYou MUST close each before your turn ends — call " +
            "`team_task({ action: 'complete', taskId, summary, artifactPaths })` with absolute paths " +
            "of files you produced. If blocked, `team_mail` to Lead first. " +
            "Ending your turn with open tasks marks them `failed` and blocks downstream work.",
        );
      }

      if (myClaimable.length > 0) {
        parts.push("\n## Other Claimable Tasks");
        parts.push("Call `claim_task({ teamId, taskId })` to pick one up after closing current work:");
        for (const task of myClaimable) {
          parts.push(`- \`${task.id}\`: ${task.title} — ${task.prompt.slice(0, 200)}`);
        }
      }

      if (openMine.length === 0 && myClaimable.length === 0) {
        parts.push(
          "\n## All Assigned Work Done",
          "No open or claimable tasks for you. Reply with a brief final status note (no tool calls) " +
            "and your turn will end cleanly with status `done`.",
        );
      }

      memberContext.addReminder(parts.join("\n"));
    };
  }

  /**
   * Build a MemberRuntimeDeps from a parent stream's ZapvolContext (the
   * spawn path — Lead is calling team_create, parentContext is alive).
   */
  function buildLaunchRuntime(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    parentContext: ZapvolContext,
  ): MemberRuntimeDeps {
    const memberContext = buildMemberContext({
      rootSandbox: parentContext.sandbox,
      teamId,
      member,
      taskId: parentContext.taskId,
      userId: parentContext.userId,
      kanbanService: parentContext.toolDeps.kanbanService,
      timezone: parentContext.timezone,
    });
    const spawnToolCallId = parentContext.team?.spawnToolCallId ?? `team-${teamId}`;
    return {
      memberContext,
      def,
      spawnToolCallId,
      pushEvent: (data) => pushTeamEvent(parentContext, spawnToolCallId, data),
    };
  }

  /**
   * Run a single member agent stream. Async — fire-and-forget from the caller's
   * perspective. Updates member status in coordinator on completion/error.
   *
   * `trigger` distinguishes spawn (first run from team_create) vs wake (re-
   * spawn from team-wake-bridge); recorded onto team_member_message for audit.
   * `wakeReason` is the prompt nudge for wake runs — null for spawn.
   */
  async function runMemberStream(
    teamId: string,
    member: TeamMember,
    initialPrompt: string,
    trigger: TeamMemberMessageTrigger,
    wakeReason: string | undefined,
    rt: MemberRuntimeDeps,
  ): Promise<void> {
    const abortController = new AbortController();
    getTeamStreams(teamId).set(member.id, abortController);

    // Filter tools: exclude Lead-only + task + user interaction tools, ensure "team" is present
    const memberToolKeys = [
      ...rt.def.toolKeys.filter((key) => !TEAM_MEMBER_EXCLUDED_TOOLS.has(key)),
      ...(!rt.def.toolKeys.includes("team") ? ["team"] : []),
    ];

    // Open the team_member_message row at stream start so we have a row id
    // for any mid-stream telemetry; finalize on stream end.
    const memberMessage = await coordinator.startMemberMessage({
      teamId,
      memberId: member.id,
      trigger,
      wakeReason,
      startedAt: Date.now(),
    });

    // Collect UI parts so we have an audit / replay record in
    // team_member_message.parts (same shape as chat_message.parts).
    const collectedParts: unknown[] = [];

    // Hoisted state mutated by try/catch and read by the unified finally
    // block. Defaults reflect the worst case (errored) so a thrown setup
    // failure still produces sensible audit row.
    let finishReason: "completed" | "idle" | "maxSteps" | "error" | "cancelled" = "error";
    let memberStatus: TeamMember["status"] = "failed";
    let stepCount = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let errorMessage: string | undefined;

    try {
      // Stream-start: baseline alive-idle state is "idle". "working" is
      // derived at read time when the member holds an in_progress task.
      // First spawn: transitions from "spawning". Wake: already "idle", no-op.
      // listMembers also resolves leadId once for the entire stream — Lead
      // doesn't swap mid-stream; next wake reads fresh team composition.
      const [, allMembers] = await Promise.all([
        coordinator.updateMemberStatus(teamId, member.id, "idle"),
        coordinator.listMembers(teamId),
      ]);
      const leadId = allMembers.find((m) => m.role === TEAM_ROLE_LEAD)?.id;
      rt.pushEvent({ teamId, type: "member", memberId: member.id, memberState: { status: "idle" } });

      // 切到 runAgentLoop 获得三层 compaction —— team-member 是长 round(maxSteps × 3),
      // 上下文窗口 OOM 风险更高。
      //
      // GC 纪律:只解构 agentStream;`stepUsages` / `captureCheckpoint` 不绑到任何局部,
      // 出 runAgentLoop 即不可达。team-member 不需要 checkpoint —— team RT 状态由
      // TeamCoordinator (DB) 管,不走 round-level checkpoint。
      const { agentStream } = await runAgentLoop({
        context: rt.memberContext,
        kind: "team-member",
        config: {
          modelId: rt.def.modelId,
          maxSteps: rt.def.maxSteps * 3, // Team members run longer than subagents
          toolKeys: memberToolKeys,
          stopConditions: rt.def.stopConditions,
          contextWindow: rt.def.contextWindow,
          compactionModelId: rt.def.compactionModelId,
          compactionFallbackModelId: rt.def.compactionFallbackModelId,
        },
        messages: [buildKickoffMessage({ id: rt.spawnToolCallId, text: initialPrompt, modelId: rt.def.modelId })],
        extraInstructions: rt.def.instructions,
        abortSignal: abortController.signal,
        logger: noopLogger,
        beforeStep: buildMemberBeforeStep(teamId, member.id, member.name, leadId, rt.memberContext),
      });

      const convId = rt.memberContext.taskId;

      const uiStream = agentStream.toUIMessageStream({
        onError: (err) => {
          log.error("team.member.stream.error", {
            teamId,
            memberId: member.id,
            err: err instanceof Error ? err.message : String(err),
          });
          return err instanceof Error ? err.message : "Member stream failed";
        },
        onFinish: ({ messages }) => {
          // Take the last assistant message — its `parts` is the assembled
          // UIMessagePart[] that team_member_message.parts wants.
          const last = messages.findLast((m) => m.role === "assistant");
          collectedParts.length = 0;
          if (last?.parts) {
            collectedParts.push(...(last.parts as unknown[]));
          } else {
            log.warn("team.member.no_assistant_message", {
              teamId,
              memberId: member.id,
              messageCount: messages.length,
            });
          }
        },
      });

      // readUIMessageStream yields the latest assembled snapshot per chunk —
      // for an N-chunk stream that's O(N²) bytes if we broadcast every yield.
      // Throttle to one broadcast per ~100ms (trailing edge), then flush the
      // final snapshot when the loop exits so the terminal state always lands.
      //
      // GC: clone parts only when actually broadcasting; reference-track the
      // latest message in between so dropped chunks don't allocate copies.
      let lastBroadcastAt = 0;
      let pendingMessage: { parts: unknown[] } | null = null;
      const THROTTLE_MS = 100;
      for await (const message of readUIMessageStream({ stream: uiStream })) {
        pendingMessage = message;
        const now = Date.now();
        if (now - lastBroadcastAt >= THROTTLE_MS) {
          broadcastMemberPart?.({ convId, teamId, memberId: member.id, parts: [...message.parts] });
          lastBroadcastAt = now;
          pendingMessage = null;
        }
      }
      if (pendingMessage) {
        broadcastMemberPart?.({ convId, teamId, memberId: member.id, parts: [...pendingMessage.parts] });
      }

      const totalUsage = await agentStream.totalUsage;
      const steps = await agentStream.steps;
      const streamFinish = await agentStream.finishReason;
      stepCount = steps.length;
      inputTokens = totalUsage.inputTokens ?? 0;
      outputTokens = totalUsage.outputTokens ?? 0;
      totalTokens = totalUsage.totalTokens ?? 0;

      // Decide finishReason + member status:
      //   open task left → fail it, member = failed (work didn't deliver)
      //   no open tasks   → idle (alive-idle, ready for wake)
      const openTasks = await coordinator.listOpenTasksByAssignee(teamId, member.id);
      if (openTasks.length > 0) {
        const cause = streamFinish === "length" ? "maxSteps" : "natural";
        await coordinator.reconcileMemberExit(teamId, member.id, cause, extractLastAssistantText(steps));
        finishReason = streamFinish === "length" ? "maxSteps" : "error";
        memberStatus = "failed";
      } else {
        // member already "idle" from stream-start write; no additional write
        // needed — natural exit keeps the alive-idle baseline.
        finishReason = streamFinish === "length" ? "maxSteps" : "idle";
        memberStatus = "idle";
      }
    } catch (error) {
      const cause = abortController.signal.aborted ? "aborted" : "errored";
      errorMessage = error instanceof Error ? error.message : String(error);
      await coordinator.reconcileMemberExit(teamId, member.id, cause, errorMessage).catch((reconcileErr) => {
        log.error("team.member.reconcile.failed", {
          teamId,
          memberId: member.id,
          err: reconcileErr instanceof Error ? reconcileErr.message : String(reconcileErr),
        });
      });
      const reconciled = await coordinator.getMember(member.id);
      memberStatus = reconciled?.status ?? "failed";
      finishReason = cause === "aborted" ? "cancelled" : "error";
      if (cause === "errored") {
        log.error("team.member.error", { teamId, memberId: member.id, name: member.name, error: errorMessage });
      }
    } finally {
      // Single finalize for both success + error paths. chargeMemberMessage
      // is a no-op when totalTokens <= 0, so it's safe to call unconditionally.
      await coordinator
        .finalizeMemberMessage({
          messageId: memberMessage.id,
          finishReason,
          parts: collectedParts,
          stepCount,
          inputTokens,
          outputTokens,
          totalTokens,
          endedAt: Date.now(),
          errorMessage,
        })
        .catch((finalizeErr) => {
          log.error("team.member.finalize.failed", {
            teamId,
            memberId: member.id,
            err: finalizeErr instanceof Error ? finalizeErr.message : String(finalizeErr),
          });
        });
      await chargeMemberMessage(memberMessage.id, totalTokens, rt.memberContext.userId, rt.memberContext.taskId);
      rt.pushEvent({ teamId, type: "member", memberId: member.id, memberState: { status: memberStatus } });
      log.info("team.member.finished", {
        teamId,
        memberId: member.id,
        name: member.name,
        trigger,
        stepCount,
        finishReason,
        memberStatus,
        totalTokens,
      });

      const streams = activeStreams.get(teamId);
      if (streams) {
        streams.delete(member.id);
        if (streams.size === 0) activeStreams.delete(teamId);
      }
    }
  }

  /**
   * Pull the final assistant message text from the steps array for failure-reason
   * snippets. Best-effort — returns undefined if no text part is found.
   * AI SDK StepResult.text is a plain string per step (may be empty for tool-only steps).
   */
  function extractLastAssistantText(steps: Array<{ text?: string }>): string | undefined {
    for (let i = steps.length - 1; i >= 0; i--) {
      const text = steps[i]?.text;
      if (typeof text === "string" && text.trim().length > 0) return text;
    }
    return undefined;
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
      const rt = buildLaunchRuntime(teamId, member, def, parentContext);
      // Fire-and-forget — stream runs concurrently
      void runMemberStream(teamId, member, initialPrompt, "spawn", undefined, rt);
    },

    async wakeMember(teamId: string, memberId: string, wakeReason: string): Promise<void> {
      const member = await coordinator.getMember(memberId);
      if (!member) {
        log.warn("team.member.wake.member_not_found", { teamId, memberId });
        return;
      }
      if (member.status === "done" || member.status === "failed") {
        log.debug("team.member.wake.skip_terminal", { teamId, memberId, status: member.status });
        return;
      }
      if (activeStreams.get(teamId)?.has(memberId)) {
        // A new stream is already running. The mailbox / event will be
        // observed naturally on its next prepareStep; no new stream needed.
        log.debug("team.member.wake.already_running", { teamId, memberId });
        return;
      }
      if (!buildWakeRuntime) {
        // Wake support not wired (e.g. desktop). The event still updated DB;
        // member just won't auto-respawn until the next manual trigger.
        log.warn("team.member.wake.no_factory", { teamId, memberId });
        return;
      }

      const wakeRt = await buildWakeRuntime(teamId, member);
      if (!wakeRt) {
        // Factory returned null — typically because the team's host
        // conversation has been deleted or its owner is gone. Treat as a
        // non-fatal skip; the team will fail open on dissolve eventually.
        log.warn("team.member.wake.runtime_unavailable", { teamId, memberId });
        return;
      }

      const spawnToolCallId = `team-${teamId}`;
      const rt: MemberRuntimeDeps = {
        memberContext: wakeRt.memberContext,
        def: wakeRt.def,
        spawnToolCallId,
        // No parent stream — UI updates not forwarded. Visibility comes from
        // team_member_message rows + the next team_status snapshot.
        pushEvent: () => {},
      };

      // The placeholder prompt satisfies AI SDK's non-empty messages
      // requirement. The actual context for this turn flows through
      // prepareStep — mailbox + claimable tasks + open tasks injected as
      // a reminder on the first step.
      const initialPrompt = `You have been woken by a team event: ${wakeReason}\n\nCheck your reminders for context and decide your next action.`;

      log.info("team.member.wake.spawning", { teamId, memberId, name: member.name });
      void runMemberStream(teamId, member, initialPrompt, "wake", wakeReason, rt);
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

export type TeamExecutionService = ReturnType<typeof createTeamExecutionService>;
