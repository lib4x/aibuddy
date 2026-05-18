/**
 * Team Repository — data access interface for Agent Team entities.
 *
 * Implementations: PG (server), SQLite (desktop), in-memory (tests).
 * Operates on the common Team / TeamMember / TeamTask / TeamMail /
 * TeamMemberMessage types.
 */

import type {
  CreateTeamTaskInput,
  SendTeamMailInput,
  SpawnMemberInput,
  Team,
  TeamMail,
  TeamMember,
  TeamMemberMessage,
  TeamMemberMessageFinishReason,
  TeamMemberMessageTrigger,
  TeamMemberStatus,
  TeamStatus,
  TeamTask,
  TeamTaskFailureCause,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";

/**
 * Input bag for creating a new team_member_message row when a member
 * stream starts. Captures the trigger + start timestamp; usage / parts /
 * finish_reason are filled in by `finalizeMemberMessage` when the stream
 * ends. Separated so we have a row to write transient parts into during
 * streaming (future) without rewriting the API.
 */
export interface StartMemberMessageInput {
  teamId: string;
  memberId: string;
  trigger: TeamMemberMessageTrigger;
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

  createTeam(taskId: string, name: string, leadAgentId?: string): Promise<Team>;
  getTeam(teamId: string): Promise<Team | null>;
  /** Find the active team for a given parent task (at most one active team per task) */
  getTeamByTaskId(taskId: string): Promise<Team | null>;
  updateTeamStatus(teamId: string, status: TeamStatus, completedAt?: number): Promise<void>;

  // ── Members ──

  addMember(teamId: string, input: SpawnMemberInput, modelId: string, role: "lead" | "member"): Promise<TeamMember>;
  getMember(memberId: string): Promise<TeamMember | null>;
  getMemberByName(teamId: string, name: string): Promise<TeamMember | null>;
  listMembers(teamId: string): Promise<TeamMember[]>;
  updateMemberStatus(memberId: string, status: TeamMemberStatus): Promise<void>;

  // ── Team Tasks ──

  createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask>;
  getTask(taskId: string): Promise<TeamTask | null>;
  listTasks(teamId: string): Promise<TeamTask[]>;
  /** Update task status + optional timing fields. Uses row-level locking for claim atomicity. */
  updateTaskStatus(taskId: string, status: TeamTaskStatus, assignedTo?: string): Promise<TeamTask>;
  completeTask(taskId: string, result: TeamTaskResult): Promise<TeamTask>;
  /** Mark a task failed with reason. Distinct from completeTask — no deliverable. */
  failTask(taskId: string, cause: TeamTaskFailureCause, reason: string): Promise<TeamTask>;
  /**
   * Open tasks (claimable or in_progress) currently held by a member.
   * Used by coordinator.reconcileMemberExit to surface what to fail on stream end.
   * Returns both `claimable` (pre-assigned but not started) and `in_progress` — either
   * state implies the member was responsible and didn't deliver.
   */
  listOpenTasksByAssignee(teamId: string, memberId: string): Promise<TeamTask[]>;

  // ── Mail (inter-member async communication) ──

  sendMail(teamId: string, from: string, input: SendTeamMailInput): Promise<TeamMail>;
  /** Consume unread mails for a member (marks readAt). Atomic. */
  consumeMail(teamId: string, memberId: string): Promise<TeamMail[]>;
  /** Count unread mails for a member (non-consuming) */
  countPendingMail(teamId: string, memberId: string): Promise<number>;
  /** Count all unread mails across the team */
  countAllPendingMail(teamId: string): Promise<number>;

  // ── Member Messages (execution records) ──

  /** Open a new member_message row at stream start. Returns the row's id. */
  startMemberMessage(input: StartMemberMessageInput): Promise<TeamMemberMessage>;
  /** Finalize a member_message row at stream end with usage + parts + finish reason. */
  finalizeMemberMessage(input: FinalizeMemberMessageInput): Promise<TeamMemberMessage>;
  /** Mark a member_message row as charged (idempotent billing). */
  markMemberMessageCreditConsumed(messageId: string): Promise<void>;
  /** List a member's execution history (most-recent first). */
  listMemberMessages(memberId: string, limit?: number): Promise<TeamMemberMessage[]>;
}
