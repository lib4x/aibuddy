/**
 * Agent Team types — multi-agent collaboration primitives.
 *
 * A Team is a group of cooperating agent sessions spawned by a Lead agent.
 * Members communicate via messages and coordinate through a shared task list.
 * Completely independent of the single-subagent `task` tool.
 */

// ============================================================================
// Team
// ============================================================================

export type TeamStatus = "active" | "completed" | "aborted";

export interface Team {
  id: string;
  /** The parent task (conversation) that spawned this team */
  taskId: string;
  /**
   * Lead agent ID — populated when team is spawned from a chat conversation.
   * Used by the team-wake-bridge to know which agent in the conversation
   * to wake when a team event fires. Absent for legacy / task-orchestrator
   * rows that pre-date the wake mechanism.
   */
  coordinatorAgentId?: string;
  name: string;
  status: TeamStatus;
  createdAt: number;
  completedAt?: number;
}

// ============================================================================
// Team Member
// ============================================================================

export const TEAM_ROLE_COORDINATOR = "coordinator" as const;
export const TEAM_ROLE_MEMBER = "member" as const;
export type TeamRole = typeof TEAM_ROLE_COORDINATOR | typeof TEAM_ROLE_MEMBER;

/** Sentinel `to` value for fan-out messages to every non-sender member. */
export const TEAM_MESSAGE_BROADCAST = "broadcast" as const;
/** Conventional Lead member name — also accepted as a message `to` alias. */
export const TEAM_COORDINATOR_MEMBER_NAME = "Coordinator" as const;

/**
 * Member status — covers both stream-alive between-tasks and stream-end
 * waiting-for-wake. Distinction between the two alive states is NOT stored —
 * `activeStreams` (in-process runtime map) tracks physical liveness; status
 * only carries the agent's work intent.
 *
 *  - spawning:  registered, first agent stream not yet launched
 *  - working:   derived at read time when member has an in_progress task
 *               (not stored; computed by team_status from the task list)
 *  - idle:      alive-idle — covers both (a) stream alive between tasks AND
 *               (b) stream has ended, member persists waiting for the next
 *               wake (message / event re-claim). A new stream is spun up via
 *               team-execution.wakeMember when an external event fires.
 *  - done:      terminal — team dissolve / max-lifetime / member explicitly
 *               wrote "no further work expected" final note
 *  - failed:    terminal — stream exited (natural / maxSteps / abort /
 *               error) while open tasks remained
 *  - cancelled: terminal — Lead explicitly removed via team_replan. Distinct
 *               from `failed` (which signals work didn't deliver); `cancelled`
 *               is a deliberate Lead decision and the member's open tasks are
 *               also marked `cancelled` (not `failed`).
 *
 * Invariant (enforced by coordinator.reconcileMemberExit at every exit path):
 *   member.status === "done"  ⇒  no in_progress task has this member as assignee.
 */
export type TeamMemberStatus = "spawning" | "working" | "idle" | "done" | "failed" | "cancelled";

export interface TeamMember {
  id: string;
  teamId: string;
  /** Human-readable name (e.g. "SecurityReviewer") — unique within a team's lifetime (including past cancelled/failed members). */
  name: string;
  /** References a SubagentDefinition.type */
  agentType: string;
  role: TeamRole;
  status: TeamMemberStatus;
  modelId: string;
  createdAt: number;
}

// ============================================================================
// Team Task (shared work item)
// ============================================================================

export type TeamTaskStatus =
  | "pending"
  | "blocked"
  | "stale"
  | "claimable"
  | "in_progress"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * Why a task can be `failed`:
 *  - the assignee's stream ended with this task still claimed (natural exit, maxSteps,
 *    abort, error) — coordinator.reconcileMemberExit closes it out
 *  - dissolve_team while task was in_progress
 *
 * Downstream of a failed or cancelled task stays `blocked` — the framework does NOT
 * auto-unblock; Lead must explicitly replan or accept the gap.
 */
export type TeamTaskFailureCause = "natural" | "maxSteps" | "aborted" | "errored" | "dissolved";

export interface TeamTask {
  id: string;
  teamId: string;
  title: string;
  /**
   * Task brief — what the assignee should do. Semantically a user-level
   * prompt for one task (parallel to `member.initialPrompt` for the
   * member-level brief). Renamed from `description` to align with the
   * project's instructions-vs-prompt vocabulary.
   */
  prompt: string;
  /** Monotonic delivery revision; starts at 1 and increments only when a completed task is reopened. */
  revision: number;
  /** Delta instruction for revision > 1. The original prompt remains the stable objective. */
  revisionInstruction?: string;
  status: TeamTaskStatus;
  /** TeamMember.id — the task-scoped member identity that permanently owns this logical task. */
  assignedTo?: string;
  /** TeamTask.id[] — must all be "completed" before this task becomes claimable */
  dependencies: string[];
  /** Upstream task revision actually consumed by the current/latest run. */
  dependencyRevisions: Record<string, number>;
  result?: TeamTaskResult;
  /** Set when status === "failed" */
  failureReason?: string;
  failureCause?: TeamTaskFailureCause;
  failedAt?: number;
  createdAt: number;
  claimedAt?: number;
  completedAt?: number;
}

export interface TeamTaskResult {
  summary: string;
  /** File paths in the parent workspace (already translated from member scope) */
  artifactPaths: string[];
}

/** Append-only delivery history for one logical team task. */
export interface TeamTaskDelivery {
  id: string;
  taskId: string;
  revision: number;
  instruction?: string;
  dependencyRevisions: Record<string, number>;
  result: TeamTaskResult;
  completedAt: number;
}

// ============================================================================
// Team Message (inter-member asynchronous communication)
//
// Each row is one delivered piece of communication. Broadcasts fan out into
// N rows (one per non-sender recipient). Recipient marks `readAt` on
// consume. Distinct from TeamMemberMessage (member execution records).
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
// Team Member Message (member execution record)
//
// One row per member stream run (spawn or wake → end). Parallel to
// chat_message: same shape `parts` jsonb for replay; finish_reason marks
// idle (alive-idle, ready for next wake) vs terminal (completed/aborted/
// errored/etc). Used for audit trail + per-member billing.
// ============================================================================

export type TeamMemberMessageTrigger = "spawn" | "wake";
export type TeamMemberActivationMode = "start" | "resume" | "revise" | "message";
/** Runtime state of one member execution, separate from the persistent member identity. */
export type TeamMemberRunStatus = "running" | "completed" | "failed" | "interrupted";

/**
 * Why a member stream run ended. Vocabulary aligned with chat_message status
 * (completed / cancelled / error) for cross-system consistency.
 *
 *  - completed:  LLM naturally stopped calling tools, no work left
 *  - idle:       alive-idle — run ended cleanly, member waits for next wake
 *  - waiting:    committed reply wait; restart must not resume it without new mail
 *  - cancelled:  abort signal fired (dissolve, user stop, wake pre-empt)
 *  - error:      runtime exception thrown during the stream
 *  - maxSteps:   stream hit its step budget before the model could stop
 */
export type TeamMemberMessageFinishReason = "completed" | "idle" | "waiting" | "cancelled" | "error" | "maxSteps";

export interface TeamMemberMessage {
  id: string;
  /** Runtime ownership token linking this audit row to team_member.stream_run_id. */
  runId?: string;
  teamId: string;
  memberId: string;
  trigger: TeamMemberMessageTrigger;
  /** Framework-selected context mode for this run. Absent only on legacy rows. */
  activationMode?: TeamMemberActivationMode;
  /** Logical task handled by this run; absent for message-only and legacy runs. */
  taskId?: string;
  /** Physical lifecycle of this single run. Member.status remains the durable identity state. */
  runStatus: TeamMemberRunStatus;
  /** What triggered this run — message content / event description. Null for spawn. */
  wakeReason?: string;
  finishReason: TeamMemberMessageFinishReason;
  /**
   * Same structure as ChatMessage.parts — text / tool-call / reasoning /
   * step-start parts. Typed as `unknown` here to keep team types decoupled
   * from chat types; renderer casts to the chat-side AppMessagePart union.
   */
  parts: unknown[];
  stepCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  startedAt: number;
  endedAt?: number;
  /** True once creditService.consume has charged the user for this run. */
  creditConsumed: boolean;
  errorMessage?: string;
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
  /** Task brief — what the assignee should do. See TeamTask.prompt. */
  prompt: string;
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
  /** Count of unread messages across the team. */
  pendingMessages: number;
}

// ============================================================================
// Team Snapshot (cold-open / historical replay)
//
// Returned by GET /api/teams/:teamId/snapshot. Composes the team-wide state
// (status view) with each member's full execution parts log so the frontend
// can hydrate teamStore + memberParts when a user opens an old conversation
// or refreshes mid-flight (in-flight parts come from team_member_message rows
// that have already finalized; truly live parts still flow via WS).
// ============================================================================

/**
 * Mutation kinds emitted by the team coordinator's event bus. Shared between
 * backend (where coordinator emits + wake-bridge subscribes) and common WS
 * messages (where the frontend mirrors the same set on `team:state-update`).
 * Single source of truth — backend's team-event-bus re-exports this.
 */
export type TeamChangeType =
  | "task_created"
  | "task_claimed"
  | "task_completed"
  | "task_revised"
  | "task_failed"
  | "task_cancelled"
  | "member_status_changed"
  | "message_sent"
  | "team_dissolved";

export interface TeamMemberMessageParts {
  memberId: string;
  runId?: string;
  activationMode?: TeamMemberActivationMode;
  taskId?: string;
  runStatus: TeamMemberRunStatus;
  /** Member's UIMessagePart[] from team_member_message.parts, ordered oldest-first. */
  parts: unknown[];
  startedAt: number;
  endedAt?: number;
  finishReason: TeamMemberMessageFinishReason;
}

/**
 * Per-member cumulative usage rollup — summed across ALL of a member's runs
 * (not just the capped parts list), so token / step totals are exact. Surfaced
 * in the roster's right-side overview. Kept separate from TeamMember (the DB
 * entity) since usage is derived from team_member_message rows, not a column.
 */
export interface TeamMemberUsage {
  memberId: string;
  totalTokens: number;
  stepCount: number;
}

export interface TeamSnapshot {
  team: Team;
  members: TeamMember[];
  tasks: TeamTask[];
  /** Append-only deliveries across all logical tasks, ordered by task then revision. */
  taskDeliveries: TeamTaskDelivery[];
  pendingMessages: number;
  /**
   * Per-member execution history. Multiple entries per member possible if it
   * was spawned + woken multiple times. Empty array for a brand-new team
   * whose members haven't ended any stream yet (in that case use WS).
   */
  memberMessages: TeamMemberMessageParts[];
  /** Per-member cumulative token / step usage (exact — summed over all runs). */
  memberUsage: TeamMemberUsage[];
}
