import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// ============================================================================
// Agent Team
// ============================================================================

export const team = pgTable(
  "team",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Polymorphic host id — holds `task.id` for task-origin teams and
    // `chat_conversation.id` for chat-origin teams. No FK on purpose:
    // the column points at two different parent tables depending on
    // origin and PG can't express "A OR B" as a constraint. Integrity
    // is enforced in the service layer (chat / task delete paths must
    // end active teams for that host).
    taskId: uuid("task_id").notNull(),
    // Lead agent in the chat conversation that spawned this team. Used by
    // team-wake-bridge to address the right agent when a team event fires.
    // Nullable for legacy rows / non-chat origins.
    coordinatorAgentId: uuid("coordinator_agent_id"),
    name: varchar("name", { length: 100 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // timestamptz: written app-side (`new Date()` on dissolve/complete). A naive
    // `timestamp` column stores the JS Date's UTC wall-clock but postgres-js reads
    // it back in the PG session tz (Asia/Shanghai here) → an 8h skew ("6h later").
    // timestamptz stores the real instant and round-trips regardless of session tz.
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("team_task_id_idx").on(t.taskId), index("team_status_idx").on(t.status)],
);

// ============================================================================
// Team Member
// ============================================================================

export const teamMember = pgTable(
  "team_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 60 }).notNull(),
    agentType: varchar("agent_type", { length: 60 }).notNull(),
    role: varchar("role", { length: 20 }).notNull().default("member"),
    status: varchar("status", { length: 20 }).notNull().default("spawning"),
    modelId: varchar("model_id", { length: 100 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // Stream liveness — both columns are written exclusively by runMemberStream.
    //  - streamRunId: UUID generated at stream entry; cleared on graceful exit
    //    (finally block) or by the reaper when claiming a stale row. Acts as
    //    a CAS token so heartbeats / reaper writes can't step on each other
    //    (e.g. an old stream resurrected after process restart gets its
    //    heartbeat update silently dropped because the run_id no longer matches).
    //  - heartbeatAt: bumped every prepareStep. Reaper considers a member
    //    "zombie" when streamRunId IS NOT NULL AND heartbeatAt < now - 120s.
    // NULL streamRunId = "no live stream right now"; the member is either
    // alive-idle waiting for an event, or terminal.
    streamRunId: uuid("stream_run_id"),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
  },
  (t) => [
    index("team_member_team_id_idx").on(t.teamId),
    // Reaper scans by (heartbeat_at) for stale rows; partial index keeps it cheap
    // by only covering rows with an active stream claim.
    index("team_member_heartbeat_idx")
      .on(t.heartbeatAt)
      .where(sql`${t.streamRunId} IS NOT NULL`),
  ],
);

// ============================================================================
// Team Task (shared work items)
// ============================================================================

export const teamTask = pgTable(
  "team_task",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 120 }).notNull(),
    prompt: text("prompt").notNull(),
    revision: integer("revision").notNull().default(1),
    revisionInstruction: text("revision_instruction"),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    assignedTo: uuid("assigned_to").references(() => teamMember.id, { onDelete: "set null" }),
    dependencies: jsonb("dependencies").notNull().default([]),
    dependencyRevisions: jsonb("dependency_revisions").notNull().default({}),
    result: jsonb("result"),
    failureCause: varchar("failure_cause", { length: 20 }),
    failureReason: text("failure_reason"),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("team_task_team_id_idx").on(t.teamId),
    index("team_task_team_status_idx").on(t.teamId, t.status),
    uniqueIndex("team_task_assigned_member_unique_idx")
      .on(t.assignedTo)
      .where(sql`${t.assignedTo} IS NOT NULL`),
  ],
);

// Append-only task deliveries. team_task.result remains the latest projection
// for existing reads/UI; this table preserves every completed revision.
export const teamTaskDelivery = pgTable(
  "team_task_delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => teamTask.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    instruction: text("instruction"),
    dependencyRevisions: jsonb("dependency_revisions").notNull().default({}),
    result: jsonb("result").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("team_task_delivery_task_revision_unique_idx").on(t.taskId, t.revision),
    index("team_task_delivery_task_completed_idx").on(t.taskId, t.completedAt),
  ],
);

// ============================================================================
// Team Message (inter-member asynchronous communication)
//
// Actor-model semantics — from / to / readAt match the messaging model: each
// row is a delivered piece of communication, readAt flips to non-null when the
// recipient's prepareStep consumes it. Broadcasts fan out to N rows (one per
// non-sender member). Distinct from team_member_message (execution records).
// ============================================================================

export const teamMessage = pgTable(
  "team_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    fromMemberId: varchar("from_member_id", { length: 100 }).notNull(),
    toMemberId: varchar("to_member_id", { length: 100 }).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    index("team_message_team_unread_idx").on(t.teamId, t.readAt),
    index("team_message_to_unread_idx").on(t.toMemberId, t.readAt),
  ],
);

// ============================================================================
// Team Member Message (member execution record)
//
// One row per member stream run (spawn or wake → end). Parallel to
// chat_message in role: both are "one agent execution unit" with a parts
// jsonb of the same shape (text / tool-call / reasoning / step-start parts).
//
// Used for:
//   - audit trail (what each member did across its lifecycle)
//   - billing (credit_consumed flag + total_tokens, charged to the user that
//     owns the host conversation)
//   - replay (parts jsonb can be re-rendered with the same UI as chat msgs)
// ============================================================================

export const teamMemberMessage = pgTable(
  "team_member_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    streamRunId: uuid("stream_run_id"),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    memberId: uuid("member_id")
      .notNull()
      .references(() => teamMember.id, { onDelete: "cascade" }),
    // 'spawn' = first stream after team_create; 'wake' = subsequent re-stream
    // triggered by team-wake-bridge when an event targets this member.
    trigger: varchar("trigger", { length: 16 }).notNull(),
    // Framework-selected context mode. Nullable for rows created before the
    // activation model was introduced; every new run writes it explicitly.
    activationMode: varchar("activation_mode", { length: 16 }),
    // Logical task handled by this run. Null for message-only / legacy runs.
    taskId: uuid("task_id").references(() => teamTask.id, { onDelete: "set null" }),
    // Physical lifecycle of this execution row. Kept separate from
    // team_member.status, which is the persistent agent identity state.
    runStatus: varchar("run_status", { length: 16 }).notNull().default("running"),
    // Free text describing what triggered this run (mail content, event desc).
    // Null for spawn runs.
    wakeReason: text("wake_reason"),
    // Why the stream ended. Vocabulary aligned with chat_message status
    // for cross-system consistency:
    //   completed   — LLM stopped calling tools, all work done
    //   idle        — alive-idle waiting for next wake (most common after a turn)
    //   cancelled   — abort signal fired (dissolve / user stop / wake pre-empt)
    //   error       — runtime exception thrown
    //   maxSteps    — hit step budget
    finishReason: varchar("finish_reason", { length: 16 }).notNull(),
    // Same shape as chat_message.parts — text/tool-call/reasoning/step-start parts.
    parts: jsonb("parts").notNull().default([]),
    stepCount: integer("step_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    totalTokens: integer("total_tokens").notNull().default(0),
    // timestamptz: both written app-side (`new Date()` at stream start / end) —
    // naive `timestamp` would skew by the PG session-tz offset on read (see the
    // note on team.completedAt). Member run times feed the roster / panel / usage.
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    // Idempotency flag for billing: creditService.consume sets this to true
    // once charged. Reconcile / retry paths check it before re-charging.
    creditConsumed: boolean("credit_consumed").notNull().default(false),
    errorMessage: text("error_message"),
  },
  (t) => [
    index("team_member_message_team_started_idx").on(t.teamId, t.startedAt),
    index("team_member_message_member_started_idx").on(t.memberId, t.startedAt),
    index("team_member_message_task_started_idx").on(t.taskId, t.startedAt),
    index("team_member_message_run_status_idx").on(t.runStatus),
    uniqueIndex("team_member_message_stream_run_unique_idx")
      .on(t.streamRunId)
      .where(sql`${t.streamRunId} IS NOT NULL`),
    index("team_member_message_credit_pending_idx").on(t.creditConsumed),
  ],
);
