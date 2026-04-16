/**
 * Team Repository — data access interface for Agent Team entities.
 *
 * Implementations: PG (server), SQLite (desktop), in-memory (tests).
 * All methods operate on the common Team/TeamMember/TeamTask/TeamMessage types.
 */

import type {
  CreateTeamTaskInput,
  SendTeamMessageInput,
  SpawnMemberInput,
  Team,
  TeamMember,
  TeamMemberStatus,
  TeamMessage,
  TeamStatus,
  TeamTask,
  TeamTaskResult,
  TeamTaskStatus,
} from "@zapvol/common";

export interface TeamRepository {
  // ── Team CRUD ──

  createTeam(taskId: string, name: string): Promise<Team>;
  getTeam(teamId: string): Promise<Team | null>;
  /** Find the active team for a given parent task (at most one active team per task) */
  getTeamByTaskId(taskId: string): Promise<Team | null>;
  updateTeamStatus(teamId: string, status: TeamStatus, completedAt?: number): Promise<void>;

  // ── Members ──

  addMember(teamId: string, input: SpawnMemberInput, modelId: string, role: "lead" | "member"): Promise<TeamMember>;
  getMember(memberId: string): Promise<TeamMember | null>;
  getMemberByName(teamId: string, name: string): Promise<TeamMember | null>;
  listMembers(teamId: string): Promise<TeamMember[]>;
  updateMemberStatus(memberId: string, status: TeamMemberStatus, streamId?: string): Promise<void>;

  // ── Team Tasks ──

  createTask(teamId: string, input: CreateTeamTaskInput): Promise<TeamTask>;
  getTask(taskId: string): Promise<TeamTask | null>;
  listTasks(teamId: string): Promise<TeamTask[]>;
  /** Update task status + optional timing fields. Uses row-level locking for claim atomicity. */
  updateTaskStatus(taskId: string, status: TeamTaskStatus, assignedTo?: string): Promise<TeamTask>;
  completeTask(taskId: string, result: TeamTaskResult): Promise<TeamTask>;

  // ── Messages ──

  sendMessage(teamId: string, from: string, input: SendTeamMessageInput): Promise<TeamMessage>;
  /** Consume unread messages for a member (marks them as read). Atomic. */
  consumeMessages(teamId: string, memberId: string): Promise<TeamMessage[]>;
  /** Count unread messages for a member (non-consuming) */
  countPendingMessages(teamId: string, memberId: string): Promise<number>;
  /** Count all unread messages across the team */
  countAllPendingMessages(teamId: string): Promise<number>;
}
