/**
 * Agent Team types — multi-agent collaboration primitives.
 *
 * A Team is a group of cooperating agent sessions spawned by a Lead agent.
 * Members communicate via messages and coordinate through a shared task list.
 * Completely independent from the single-subagent `task` tool.
 */

// ============================================================================
// Team
// ============================================================================

export type TeamStatus = "active" | "completed" | "aborted";

export interface Team {
  id: string;
  /** The parent task (conversation) that spawned this team */
  taskId: string;
  name: string;
  status: TeamStatus;
  createdAt: number;
  completedAt?: number;
}

// ============================================================================
// Team Member
// ============================================================================

export type TeamMemberRole = "lead" | "member";
export type TeamMemberStatus = "idle" | "running" | "completed" | "error";

export interface TeamMember {
  id: string;
  teamId: string;
  /** Human-readable name (e.g. "SecurityReviewer") */
  name: string;
  /** References a SubagentDefinition.type */
  agentType: string;
  role: TeamMemberRole;
  status: TeamMemberStatus;
  modelId: string;
  /** Active agent stream identifier (set while running) */
  streamId?: string;
  createdAt: number;
}

// ============================================================================
// Team Task (shared work item)
// ============================================================================

export type TeamTaskStatus = "pending" | "blocked" | "claimable" | "in_progress" | "completed";

export interface TeamTask {
  id: string;
  teamId: string;
  title: string;
  description: string;
  status: TeamTaskStatus;
  /** TeamMember.id — who claimed this task */
  assignedTo?: string;
  /** TeamTask.id[] — must all be "completed" before this task becomes claimable */
  dependencies: string[];
  result?: TeamTaskResult;
  createdAt: number;
  claimedAt?: number;
  completedAt?: number;
}

export interface TeamTaskResult {
  summary: string;
  /** File paths in the parent workspace (already translated from member scope) */
  artifactPaths: string[];
}

// ============================================================================
// Team Message (inter-member communication)
// ============================================================================

export interface TeamMessage {
  id: string;
  teamId: string;
  /** TeamMember.id or "system" */
  from: string;
  /** TeamMember.id or "broadcast" */
  to: string;
  content: string;
  createdAt: number;
  readAt?: number;
}

// ============================================================================
// Input types (for creating entities)
// ============================================================================

export interface CreateTeamInput {
  name: string;
}

export interface SpawnMemberInput {
  name: string;
  agentType: string;
  /** Initial prompt for the member (self-contained task description) */
  initialPrompt: string;
}

export interface CreateTeamTaskInput {
  title: string;
  description: string;
  /** TeamTask.id[] — dependency list */
  dependencies?: string[];
  /** Optionally pre-assign to a specific member */
  assignedTo?: string;
}

export interface CompleteTeamTaskInput {
  summary: string;
  artifactPaths: string[];
}

export interface SendTeamMessageInput {
  /** TeamMember.id or "broadcast" */
  to: string;
  content: string;
}

// ============================================================================
// Team Status (aggregate view)
// ============================================================================

export interface TeamStatusView {
  team: Team;
  members: TeamMember[];
  tasks: TeamTask[];
  pendingMessages: number;
}
