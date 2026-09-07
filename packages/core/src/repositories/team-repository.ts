/**
 * Team Repository — data access interface for Agent Team entities.
 *
 * Implementations: PG (server), SQLite (desktop), in-memory (tests).
 * Operates on the common Team / TeamMember / TeamTask / TeamMessage /
 * TeamMemberMessage types.
 */

import type {
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  Team,
  TeamMember,
  TeamMemberActivationMode,
  TeamMemberMessage,
  TeamMemberMessageFinishReason,
  TeamMemberMessageTrigger,
  TeamMemberStatus,
  TeamMessage,
  TeamStatus,
  TeamTask,
  TeamTaskDelivery,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@aibuddy/common";

/**
 * Input bag for creating a new team_member_message row when a member
 * stream starts. Captures the trigger + start timestamp; usage / parts /
 * finish_reason are filled in by `finalizeMemberMessage` when the stream
 * ends. Separated so we have a row to write transient parts into during
 * streaming (future) without rewriting the API.
 */
export interface StartMemberMessageInput {
  runId: string;
  teamId: string;
  memberId: string;
  trigger: TeamMemberMessageTrigger;
  activationMode: TeamMemberActivationMode;
  taskId?: string;
  wakeReason?: string;
  startedAt?: number;
}

/**
 * Input bag for finalizing a team_member_message row at stream end —
 * carries usage + parts + finish reason.
 */
export interface FinalizeMemberMessageInput {
  messageId: string;
  finishReason: TeamMemberMessageFinishReason;
  parts: unknown[];
  stepCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  endedAt?: number;
  errorMessage?: string;
}

export interface TeamRepository {
  // ── Team CRUD ──

  createTeam(taskId: string, name: string, coordinatorAgentId?: string): Promise<Team>;
  getTeam(teamId: string): Promise<Team | null>;
  /** Find the active team for a given parent task (at most one active team per task) */
  getTeamByTaskId(taskId: string): Promise<Team | null>;
  updateTeamStatus(teamId: string, status: TeamStatus, completedAt?: number): Promise<void>;

  // ── Members ──

  addMember(
    teamId: string,
    input: SpawnMemberInput,
    modelId: string,
    role: "coordinator" | "member",
  ): Promise<TeamMember>;
  getMember(memberId: string): Promise<TeamMember | null>;
  getMemberByName(teamId: string, name: string): Promise<TeamMember | null>;
  /**
   * Existence check across the team's entire history (including cancelled / failed members).
   * Used at replan-time to enforce: member names are never reused.
   */
  memberNameEverUsed(teamId: string, name: string): Promise<boolean>;
  listMembers(teamId: string): Promise<TeamMember[]>;
  updateMemberStatus(memberId: string, status: TeamMemberStatus): Promise<void>;

  // ── Stream liveness (heartbeat / reaper) ──
  //
  // The next four methods own the (stream_run_id, heartbeat_at) columns on
  // team_member. Application code never reads or writes them directly —
  // they're a private contract between runMemberStream and the reaper.
  //
  // Lifecycle:
  //   start  → claimMemberStream(memberId, runId) writes (runId, now)
  //   step N → heartbeatMember(memberId, runId)   bumps heartbeat_at (CAS by runId)
  //   end    → releaseMemberStream(memberId, runId) clears (NULL, NULL) (CAS by runId)
  //   reaper → listStaleStreams() returns members where heartbeat is older than threshold
  //
  // CAS by runId is what makes this safe across multiple server instances:
  // a heartbeat from instance A on a runId that the reaper on instance B
  // has already cleared returns false → A knows it's been disowned and
  // can abort itself.

  /**
   * Mark a member as having an active stream. Returns true if the claim
   * succeeded; false if another stream already holds a (non-stale) claim.
   * In the current single-instance design this rarely returns false (the
   * in-process activeStreams map already serializes), but the CAS semantics
   * are needed for the reaper-vs-stream interlock and for future multi-
   * instance support.
   */
  claimMemberStream(memberId: string, runId: string): Promise<boolean>;

  /**
   * CAS-update heartbeat_at = now WHERE id=? AND stream_run_id=?. Returns
   * true when the update landed (stream is still the rightful owner) and
   * false when the runId no longer matches (reaper or another stream took
   * over) — the caller should abort itself in the latter case.
   */
  heartbeatMember(memberId: string, runId: string): Promise<boolean>;

  /**
   * Release the stream claim — sets stream_run_id = NULL only if the runId
   * still matches. Always silent on mismatch (the reaper / replacement
   * stream already won, no work to do).
   */
  releaseMemberStream(memberId: string, runId: string): Promise<void>;
  /** Atomically release only when both run id and stale heartbeat still match. */
  reapMemberStream(memberId: string, runId: string, staleBefore: Date): Promise<boolean>;

  /**
   * Reaper scan — find member rows that hold a claim whose last heartbeat
   * is older than the given threshold. Returns the runId so the reaper can
   * CAS-clear it without racing a replacement stream that may have already
   * taken over.
   */
  listStaleStreams(staleBefore: Date): Promise<Array<{ teamId: string; memberId: string; runId: string }>>;

  /**
   * Force-clear every stream_run_id on active teams. Called at server boot
   * before recovery wakes — the previous process's claims are guaranteed
   * dead (the in-process AbortControllers are gone), so wiping the column
   * unblocks the new process to claim fresh runIds without waiting on the
   * reaper's 90s tick.
   */
  forceReleaseAllStreams(): Promise<Array<{ memberId: string; runId: string }>>;

  // ── Team Tasks ──

  createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask>;
  getTask(taskId: string): Promise<TeamTask | null>;
  /** Lookup the in_progress task currently assigned to a member (at most one — invariant). */
  getInProgressTaskByMember(teamId: string, memberId: string): Promise<TeamTask | null>;
  listTasks(teamId: string): Promise<TeamTask[]>;
  /** Atomic compare-and-set status transition. */
  transitionTaskStatus(
    taskId: string,
    expectedStatuses: TeamTaskStatus[],
    status: TeamTaskStatus,
    assignedTo?: string,
  ): Promise<TeamTask>;
  completeTask(taskId: string, result: TeamTaskResult): Promise<TeamTask>;
  /** Reopen a completed logical task as its next revision while preserving the previous result projection. */
  reviseTask(taskId: string, instruction: string, status?: "in_progress" | "stale"): Promise<TeamTask>;
  /** Snapshot the exact upstream revisions this task is about to consume. */
  updateTaskDependencyRevisions(taskId: string, revisions: Record<string, number>): Promise<TeamTask>;
  /** Append-only delivery history, oldest revision first. */
  listTaskDeliveries(taskId: string): Promise<TeamTaskDelivery[]>;
  /** Mark a task failed (stream-exit / abort path). Sets failureCause + failureReason + failedAt. */
  failTask(taskId: string, cause: TeamTaskFailureCause, reason: string): Promise<TeamTask>;
  /** Mark a task cancelled (Lead-initiated via replan). Reason logged for audit; no cause field. */
  cancelTask(taskId: string, reason: string): Promise<TeamTask>;
  /**
   * Open tasks (claimable or in_progress) currently held by a member.
   * Used by coordinator.reconcileMemberExit to surface what to fail on stream end.
   * Returns both `claimable` (pre-assigned but not started) and `in_progress` — either
   * state implies the member was responsible and didn't deliver.
   */
  listOpenTasksByAssignee(teamId: string, memberId: string): Promise<TeamTask[]>;

  // ── Messages (inter-member async communication) ──

  sendMessage(teamId: string, from: string, input: SendTeamMessageInput): Promise<TeamMessage>;
  /** Consume unread messages for a member (marks readAt). Atomic. */
  consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]>;
  /** Count unread messages for a member (non-consuming) */
  countPendingMessages(teamId: string, memberId: string): Promise<number>;
  /** Count all unread messages across the team */
  countAllPendingMessages(teamId: string): Promise<number>;

  // ── Member Messages (execution records) ──

  /** Open a new member_message row at stream start. Returns the row's id. */
  startMemberMessage(input: StartMemberMessageInput): Promise<TeamMemberMessage>;
  /** Finalize a member_message row at stream end with usage + parts + finish reason. */
  finalizeMemberMessage(input: FinalizeMemberMessageInput): Promise<TeamMemberMessage>;
  /** Terminalize orphaned physical runs without changing the durable member identity. */
  interruptMemberRun(memberId: string, runId: string, reason: string): Promise<boolean>;
  /** Mark a member_message row as charged (idempotent billing). */
  markMemberMessageCreditConsumed(messageId: string): Promise<void>;
  /** List a member's execution history (most-recent first). */
  listMemberMessages(memberId: string, limit?: number): Promise<TeamMemberMessage[]>;
}
