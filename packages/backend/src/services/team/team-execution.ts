/**
 * Team Execution Service — manages concurrent member agent streams.
 *
 * Completely independent of TaskOrchestrator. Reuses only the low-level
 * primitives: agentLoop, RuntimeContext. Member sandbox is the SAME
 * sandbox as Lead's — see buildMemberContext for the path-coordinate
 * unification rationale.
 *
 * Lifecycle:
 * 1. Lead agent calls team_create → team.tool calls execution.launchMember()
 * 2. Each member gets its own scoped sandbox, RuntimeContext, and agent stream
 * 3. Members run concurrently, consuming messages via prepareStep
 * 4. On completion or dissolution, streams are stopped and cleaned up
 *
 * This service is stateless — all state lives in TeamCoordinator (DB-backed).
 * It only tracks active AbortControllers for running member streams.
 */

import { randomUUID } from "crypto";
import { isStepCount, readUIMessageStream, toUIMessageStream } from "ai";

import {
  DataPartEvent,
  DEFAULT_PLANNING_MODE,
  INTERRUPTED_TOOL_ERROR_TEXT,
  TEAM_ROLE_LEAD,
  terminatePendingToolParts,
} from "@zapvol/common";
import type { TeamMember, TeamMemberMessageTrigger } from "@zapvol/common";
import { selectPlanningTool, TEAM_MEMBER_EXCLUDED_TOOLS } from "@zapvol/common/ai/constants";

import { runAgentLoop } from "../../agent/agent-loop";
import { buildKickoffMessage } from "../../agent/agent-setup";
import { runtimeContextSchema, type RuntimeContext, type ToolContext } from "../../agent/context";
import { loadoutStopConditions } from "../../agent/tools";
import type { SubagentDefinition } from "../../agent/types";
import { createInMemoryLocker, type Locker } from "../../infra/locker";
import { getLogger } from "../../logger";
import { describeError } from "../../utils/error-utils";
import type { CreditService } from "../credit-service";
import type { KanbanService } from "../kanban-service";
import type { TeamCoordinator } from "./team-coordinator";

const log = getLogger("team-execution");

/**
 * Everything a single member stream run needs to execute — abstracted away
 * from "where it came from" (parent stream during spawn vs. server-rebuilt
 * during wake). Both code paths produce this and feed it to runMemberStream.
 *
 * Note: userId / taskId live on `memberContext` (set by buildMemberContext);
 * we don't duplicate them at this layer.
 */
export interface MemberRuntimeDeps {
  /** Member's per-call RuntimeContext (sandbox-scoped, team identity set). */
  memberContext: RuntimeContext;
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
  memberContext: RuntimeContext;
  def: SubagentDefinition;
}

/**
 * Build a member's RuntimeContext.
 *
 * Sandbox model — all members of a team SHARE the Lead's sandbox and
 * workspace path 1:1. There is no per-member sub-directory wrapping.
 * From any member's view there's just one workspace (the same path Lead
 * sees in its system prompt), so file references coordinate by FILENAME,
 * not by path-prefix-per-member.
 *
 * Why not isolate each member into its own sub-dir:
 *   - Common DAG shape: C dependsOn [A, B]. If A/B/C each had their own
 *     sub-dir, C would have to juggle 2+ different UUID-bearing absolute
 *     paths to read upstream artifacts. LLMs lose on this — paths get
 *     mistyped, prompt-bloat grows with N members.
 *   - Write conflicts are a prompt-engineering concern, not a sandbox
 *     concern: when Lead writes the task brief it should specify the
 *     output filename per member (e.g. "Researcher: write to
 *     research.md", "Writer: write to draft.md"). LLMs respect this.
 *
 * The only per-call additions are team identity (memberId / teamId /
 * memberName) so team tools can resolve them without LLM-visible UUIDs.
 *
 * Shared by spawn (parent stream provides root sandbox) and wake (server
 * factory creates a fresh root sandbox).
 */
export function buildMemberContext(params: {
  rootSandbox: RuntimeContext["sandbox"];
  teamId: string;
  member: TeamMember;
  taskId: string;
  userId: string;
  timezone?: string;
}): RuntimeContext {
  return runtimeContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: params.rootSandbox,
    workspace: params.rootSandbox.workspace,
    timezone: params.timezone,
    team: {
      memberId: params.member.id,
      teamId: params.teamId,
      memberName: params.member.name,
    },
  });
}

export type MemberWakeRuntimeFactory = (teamId: string, member: TeamMember) => Promise<MemberWakeRuntime | null>;

export interface TeamExecutionDeps {
  coordinator: TeamCoordinator;
  /**
   * Kanban service for member runtimes (spawn path). Injected at construction so
   * `launchMember` doesn't need the parent's full RuntimeContext — its `parentContext`
   * param is the narrowed `ToolContext`. Passed to each member's runAgentLoop as `toolServices`.
   * Optional: environments without kanban wiring skip it (members just lack the kanban tool).
   */
  kanbanService?: KanbanService;
  /**
   * Credit service for billing member execution tokens. Each completed
   * stream is charged to the user that owns the host conversation, with
   * the team_member_message id as the messageId reference (mirroring how
   * chat charges per assistant message).
   */
  creditService: CreditService;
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
  /**
   * wakeMember 的分布式锁。没有它的话，wake 事件经 Redis pub/sub fan-out
   * 到每个节点，每个节点看到自己进程内 `activeStreams` 是空的，就都会起一份
   * member 流 —— 同一 (teamId, memberId) 被 N 个节点并发执行。
   * `acquire("member:<memberId>")` 把这次唤醒收敛到唯一一个节点，其他节点 silent skip。
   *
   * 不注入时默认 in-memory Locker —— desktop / 单节点部署本来就没有跨进程问题，
   * 进程内 `activeStreams` 已经够用。server 侧 wiring 会注入 Redis-backed Locker。
   */
  wakeLocker?: Locker;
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
    parentContext: ToolContext,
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
  /**
   * Abort a single member's stream by memberId. Used by team_replan's cancel
   * path so that cascade-cancelled members stop emitting work / billing
   * tokens immediately — without it, the stream keeps running until the next
   * prepareStep observes the cancelled task and exits naturally (or hits
   * maxSteps). No-op when the member has no active stream in this process.
   */
  stopMember(teamId: string, memberId: string): Promise<void>;
  stopAllMembers(teamId: string): Promise<void>;
}

export function createTeamExecutionService(deps: TeamExecutionDeps) {
  const { coordinator, creditService, buildWakeRuntime, broadcastMemberPart } = deps;
  // 默认 in-memory —— 单节点 / desktop 场景下行为跟引入 Locker 之前一致
  // （进程内 `activeStreams` Map 已经做了序列化）。server 侧 wiring 会覆盖为 Redis 版。
  const wakeLocker: Locker = deps.wakeLocker ?? createInMemoryLocker({ defaultTtlSec: 90, defaultHeartbeatMs: 30_000 });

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
    parentContext: ToolContext,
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
   * 通过 `memberContext.setReminder("member", …)` 写入 reminder,agentLoop 的 prepareStep 自动
   * 在 cache control 之后追加。keyed upsert —— 每步覆写同一槽位,不累积(旧的无键 push 会每步攒一份)。
   * 不直接改 messages —— 那是 compaction 的 owner。
   */
  function buildMemberBeforeStep(
    teamId: string,
    memberId: string,
    memberName: string,
    leadId: string | undefined,
    memberContext: RuntimeContext,
  ): () => Promise<void> {
    return async () => {
      // Heartbeat lives on a wall-clock timer started in runMemberStream —
      // not here. Per-step heartbeat was the original design but a slow
      // tool call (large write_file, slow API) would hold a step for
      // minutes and the reaper would falsely declare the stream a zombie.
      // The timer fires every 30s regardless of LLM pacing and aborts
      // this controller if the CAS-by-runId check ever fails.

      // 1. Identity (injected every step so the LLM can call team tools
      //    that all require teamId — static system prompts lose it within
      //    ~5 steps without this re-injection).
      //    Note: leadId is hoisted to runMemberStream — Lead doesn't swap
      //    mid-stream in practice. If team composition changes, the next
      //    wake spawns a fresh stream with refreshed leadId.

      // 2. Consume pending messages (member's inbox)
      const messages = await coordinator.consumeMessages(teamId, memberId);

      // 3. Open + claimable tasks
      // Atomic transition: a pre-assigned claimable task is automatically promoted
      // to in_progress when the member sees it — there's no separate "claim" action
      // for the LLM to invoke. (All tasks are pre-assigned in the new model.)
      const [openMine, claimable] = await Promise.all([
        coordinator.listOpenTasksByAssignee(teamId, memberId),
        coordinator.getClaimableTasks(teamId),
      ]);
      const myClaimable = claimable.filter((t) => t.assignedTo === memberId);

      // Auto-promote any claimable tasks assigned to me → in_progress.
      // This removes the need for the LLM to make a claim call; from its view it
      // simply sees an in_progress task in the next reminder and executes.
      const promoted: typeof openMine = [];
      for (const t of myClaimable) {
        try {
          const updated = await coordinator.claimTask(teamId, t.id, memberId);
          promoted.push(updated);
        } catch {
          // Race with another path — ignore; next prepareStep will see the truth.
        }
      }
      const allOpen = [...openMine, ...promoted];

      // 4. Build reminder text — uses member NAME as the only identifier.
      // No UUIDs are surfaced to the LLM.
      const parts: string[] = [
        "## Your Identity",
        `- Your name: \`${memberName}\``,
        ...(leadId ? [`- Lead: \`Lead\` (use this name when sending team_send_message to the Lead)`] : []),
        "",
        "You reference yourself by name only. The framework handles team / task IDs internally — " +
          "never invent UUIDs or pass them to any tool.",
      ];

      if (messages.length > 0) {
        parts.push("\n## Incoming Team Messages");
        for (const message of messages) {
          const sender = message.from === "system" ? "System" : message.from;
          parts.push(`**From ${sender}:** ${message.content}`);
        }
      }

      if (allOpen.length > 0) {
        parts.push("\n## Your Current Work");
        for (const t of allOpen) {
          parts.push(`**${t.title}**\n${t.prompt}`);
        }
        parts.push(
          "\nWhen you're done, call `complete({ summary, paths })` with a brief summary and the " +
            "absolute paths of any files you produced. End-of-turn without `complete` = task fails = " +
            "downstream work blocks. If you're blocked, send a `team_send_message` to Lead before ending your turn.",
        );
      } else {
        parts.push(
          "\n## No Work Right Now",
          "You have no in_progress or claimable task. Either your initial task is still gated on upstream " +
            "members (you will be woken when they complete), or all your work is done. End your turn cleanly " +
            "with a brief one-line status note (no tool calls). The framework keeps you alive and wakes you " +
            "when a message arrives, a task unblocks, or the team dissolves.",
        );
      }

      memberContext.setReminder("member", parts.join("\n"));
    };
  }

  /**
   * Build a MemberRuntimeDeps from a parent stream's RuntimeContext (the
   * spawn path — Lead is calling team_create, parentContext is alive).
   */
  function buildLaunchRuntime(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    parentContext: ToolContext,
  ): MemberRuntimeDeps {
    const memberContext = buildMemberContext({
      rootSandbox: parentContext.sandbox,
      teamId,
      member,
      taskId: parentContext.taskId,
      userId: parentContext.userId,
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

    // Per-stream identity for the heartbeat / reaper interlock. Generated
    // up-front (before any await) so a concurrent recover / reaper can't
    // pre-empt us between claim and first heartbeat — only one runId can
    // win the claim; if a parallel recover gets there first, our claim
    // overwrites (in single-instance) or our first heartbeat fails (in
    // multi-instance, future) and we abort cleanly via beforeStep.
    const runId = randomUUID();
    await coordinator.claimMemberStream(member.id, runId);

    // Independent heartbeat timer — runs on wall-clock cadence, decoupled
    // from LLM step pacing. Critical reason: a single step's tool call
    // (write_file on a large file, slow API request) can hold execution
    // for minutes; per-step heartbeats via beforeStep would go stale and
    // the reaper would falsely declare the stream a zombie, abort it
    // mid-tool, and emit task_failed — exactly the bug this guards.
    //
    // Interval 30s vs reaper's 120s stale threshold gives 4× safety
    // margin: a single missed write (DB blip) still leaves us with one
    // more attempt before being declared stale.
    //
    // CAS-disowned (heartbeat returns false): the reaper has already
    // claimed us as zombie. The stream's beforeStep / finally paths
    // observe this on the next entry and abort cleanly — the timer
    // itself just logs and continues; it shouldn't race the abort path.
    const heartbeatTimer = setInterval(() => {
      void coordinator
        .heartbeatMember(member.id, runId)
        .then((owned) => {
          if (!owned) {
            // CAS failed — the reaper has already declared this stream
            // a zombie and cleared the run_id, or a replacement stream
            // has taken over. Either way we have no business continuing.
            log.warn("team.member.heartbeat.disowned", {
              teamId,
              memberId: member.id,
              runId,
            });
            abortController.abort();
          }
        })
        .catch((err) => {
          // DB blip on a single tick — don't abort, the next tick has 90s
          // of margin before the 120s stale threshold fires.
          log.warn("team.member.heartbeat.timer_failed", {
            teamId,
            memberId: member.id,
            runId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }, 30_000);
    if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();

    // Filter tools: exclude Lead-only + task + user interaction tools, ensure "team" is present.
    // Members carry no per-task planning mode → resolve to the platform default so a member never
    // sees both write_todos and plan/advance at once (idempotent if rt.def was already resolved).
    const memberToolKeys = selectPlanningTool(
      [
        ...rt.def.toolKeys.filter((key) => !TEAM_MEMBER_EXCLUDED_TOOLS.has(key)),
        ...(!rt.def.toolKeys.includes("team") ? ["team"] : []),
      ],
      DEFAULT_PLANNING_MODE,
    );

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
    // team_member_message.parts (same shape as chat_message.parts). `collectedParts`
    // is the SDK's final assembled snapshot, set in toUIMessageStream.onEnd — which
    // does NOT fire on a hard abort. `latestStreamedParts` mirrors the last snapshot
    // yielded by the consumption loop (which always runs), so the finally block still
    // has the live frame (incl. a pending tool part) to terminalize on abort.
    const collectedParts: unknown[] = [];
    let latestStreamedParts: readonly unknown[] = [];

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

      // 切到 agentLoop 获得三层 compaction —— team-member 是长 turn(maxSteps × 3),
      // 上下文窗口 OOM 风险更高。
      //
      // GC 纪律:只解构 agentStream;`stepUsages` 不绑到任何局部,出 agentLoop 即不可达。
      // team-member 无 turn-level checkpoint —— team RT 状态由 TeamCoordinator (DB) 管。
      // Team members do NOT inherit subagent stopConditions (which typically
      // include stopOnComplete). For team usage `complete` notifies the coordinator
      // but does NOT terminate the stream — the member may continue working on
      // additional tasks (e.g. assigned via replan) or end the turn naturally
      // when prepareStep signals "no work right now". Only step budget remains.
      const memberMaxSteps = rt.def.maxSteps * 3;
      const { agentStream } = await runAgentLoop({
        context: rt.memberContext,
        config: {
          model: rt.def.model,
          maxSteps: memberMaxSteps,
          toolKeys: memberToolKeys,
          stopConditions: [...loadoutStopConditions(memberToolKeys), isStepCount(memberMaxSteps)],
          compactionModel: rt.def.compactionModel,
        },
        input: {
          kind: "team",
          messages: [buildKickoffMessage({ id: rt.spawnToolCallId, text: initialPrompt })],
          extraInstructions: rt.def.instructions,
        },
        // team 成员的稳定 turn id = spawnToolCallId(同 kickoff 消息 id)。隔离路径无 snapshotRepo → 位置戳丢弃,无害。
        assistantId: rt.spawnToolCallId,
        control: {
          abortSignal: abortController.signal,
          beforeStep: buildMemberBeforeStep(teamId, member.id, member.name, leadId, rt.memberContext),
        },
        // Member tool-build services (construction-time) — kanban injected at team-execution
        // construction; passed here instead of riding the member runtime context.
        toolServices: { kanbanService: deps.kanbanService },
      });

      const convId = rt.memberContext.taskId;

      const uiStream = toUIMessageStream({
        stream: agentStream.stream,
        onError: (err) => {
          log.error("team.member.stream.error", {
            teamId,
            memberId: member.id,
            err: describeError(err),
          });
          return err instanceof Error ? err.message : "Member stream failed";
        },
        onEnd: ({ messages }) => {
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
        latestStreamedParts = message.parts;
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

      const totalUsage = await agentStream.usage;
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
      // Stop the heartbeat timer first so we don't race the release below —
      // a tick firing after releaseMemberStream cleared the runId would just
      // CAS-fail (harmless), but it's pointless work + log noise.
      clearInterval(heartbeatTimer);

      // 优雅 abort 会从 for-await 正常退出(走 try 成功分支,finishReason 非 cancelled),
      // catch-abort 则 finishReason=cancelled —— 两条路径都以 signal.aborted 为准收尾在途工具:
      // 停在 input-available 的孤儿 part 收成终态,否则成员卡片永久 shimmer(实时 + 重开)。
      // Prefer the SDK's final assembled snapshot (collectedParts, set in onEnd); on a
      // hard abort onEnd may never fire, leaving it empty — fall back to the last frame
      // the consumption loop streamed so terminalize has real parts to close out (else
      // the member card keeps its pending-tool shimmer forever).
      const baseParts = collectedParts.length > 0 ? collectedParts : [...latestStreamedParts];
      const partsToSave = abortController.signal.aborted
        ? terminatePendingToolParts(baseParts, INTERRUPTED_TOOL_ERROR_TEXT)
        : baseParts;
      if (abortController.signal.aborted) {
        // 再广播一次终态,让实时视图与持久化一致(流内最后一帧仍是 pending)。
        broadcastMemberPart?.({
          convId: rt.memberContext.taskId,
          teamId,
          memberId: member.id,
          parts: [...partsToSave],
        });
      }

      // Single finalize for both success + error paths. chargeMemberMessage
      // is a no-op when totalTokens <= 0, so it's safe to call unconditionally.
      await coordinator
        .finalizeMemberMessage({
          messageId: memberMessage.id,
          finishReason,
          parts: partsToSave,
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

      // Release the DB-level claim — CAS by runId so we don't accidentally
      // wipe a replacement stream's claim if the reaper already cycled us out.
      // Best-effort: failure here just leaves a stale row for the reaper to
      // clean up on its next tick.
      await coordinator.releaseMemberStream(member.id, runId).catch((err) => {
        log.warn("team.member.release_failed", {
          teamId,
          memberId: member.id,
          runId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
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
      parentContext: ToolContext,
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
      if (member.status === "done" || member.status === "failed" || member.status === "cancelled") {
        log.debug("team.member.wake.skip_terminal", { teamId, memberId, status: member.status });
        return;
      }
      if (activeStreams.get(teamId)?.has(memberId)) {
        // Either a real stream is running OR a concurrent wake has already
        // claimed the slot (placeholder set just below). Either way, the
        // mailbox / event will be observed on the next prepareStep — no new
        // stream needed.
        log.debug("team.member.wake.already_running", { teamId, memberId });
        return;
      }
      if (!buildWakeRuntime) {
        // Wake support not wired (e.g. desktop). The event still updated DB;
        // member just won't auto-respawn until the next manual trigger.
        log.warn("team.member.wake.no_factory", { teamId, memberId });
        return;
      }

      // 跨节点 acquire —— 把进程内 activeStreams 的"只起一份"保证扩展到所有
      // 共享 bus 的节点。否则一个 Redis pub/sub wake 事件会被每个节点收到，
      // 每个节点看到自己的 activeStreams 是空的就都起一份流 —— 同一 member 多
      // 节点并发跑。锁 key 走全局唯一的 memberId (UUID)。acquire 失败说明别的
      // 节点已经拿到，silent skip；那边节点会在自己的 prepareStep 里看到 mailbox。
      const lockHandle = await wakeLocker.acquire(`member:${memberId}`);
      if (!lockHandle) {
        log.debug("team.member.wake.lock_held_elsewhere", { teamId, memberId });
        return;
      }

      // Reserve the activeStreams slot SYNCHRONOUSLY before any await so a
      // concurrent wake (same member, near-simultaneous events) short-circuits
      // at the `already_running` check above. Without this, both wakes would
      // pass the check, both would await buildWakeRuntime (~hundreds of ms
      // for sandbox.ensureReady), and both would call runMemberStream — two
      // parallel team_member_message rows, double billing, racing complete().
      //
      // The placeholder is a real AbortController so stopMember can still
      // abort us during the buildWakeRuntime window. runMemberStream
      // overwrites the map entry with its own controller on entry; the
      // placeholder's abort signal is dropped — acceptable because the
      // window is short and a mid-buildWakeRuntime abort just causes that
      // build to finish and then the stream to immediately observe terminal
      // state on first prepareStep.
      const placeholderController = new AbortController();
      getTeamStreams(teamId).set(memberId, placeholderController);

      let wakeRt: MemberWakeRuntime | null;
      try {
        wakeRt = await buildWakeRuntime(teamId, member);
      } catch (err) {
        // Roll back the reservation so a future wake can try again.
        activeStreams.get(teamId)?.delete(memberId);
        await lockHandle.release();
        log.error("team.member.wake.runtime_build_failed", {
          teamId,
          memberId,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      if (!wakeRt) {
        activeStreams.get(teamId)?.delete(memberId);
        await lockHandle.release();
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

      // heartbeat 在 stream 运行期间持续续约 TTL。runMemberStream 的 promise
      // 落定（成功或失败）时释放 —— 让后续 wake（无论同节点还是别的节点）能立刻
      // 接手，不必等 TTL 自然过期。
      const stopHeartbeat = lockHandle.startHeartbeat();

      log.info("team.member.wake.spawning", { teamId, memberId, name: member.name });
      void runMemberStream(teamId, member, initialPrompt, "wake", wakeReason, rt).finally(() => {
        stopHeartbeat();
        void lockHandle.release();
      });
    },

    async stopMember(teamId: string, memberId: string): Promise<void> {
      const controller = activeStreams.get(teamId)?.get(memberId);
      if (!controller) return;
      log.info("team.member.stopping", { teamId, memberId });
      controller.abort();
      // Brief grace so the runMemberStream finally block (reconcile + finalize)
      // can land before the caller moves on.
      await new Promise((resolve) => setTimeout(resolve, 50));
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
