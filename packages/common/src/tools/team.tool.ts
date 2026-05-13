/**
 * Agent Team tools — shared definitions (input schemas + output types).
 *
 * The "team" config key exposes 5 tool names, ALL visible to both Lead and Member:
 *   team_create    — Lead creates team + spawns initial members
 *   team_dissolve  — Lead tears down team + aborts member streams
 *   team_task      — task write operations (create / claim / complete)
 *   team_status    — read team-wide state (members + tasks + pendingMessages);
 *                    Lead long-polls, Member is forced to snapshot
 *   team_message   — DM to a member or broadcast
 *
 * Why team_status is separate from team_task: its scope is the whole team
 * (members + tasks + messages), not a single task; and it's a read+blocking
 * action, which doesn't compose with team_task's three write actions. Keeping
 * them split makes each tool's purpose unambiguous.
 *
 * Role enforcement lives inside each tool's `execute` (throws on misuse),
 * NOT in the tool set — keeps the tool block stable across roles so prompt-
 * cache structure doesn't drift between Lead and Member contexts.
 */

import { z } from "zod";

import { TOOL_NAME_TEAM, TOOL_NAME_TEAM_CREATE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ── team_create ──────────────────────────────────────────────────

export const teamCreateInputSchema = z.object({
  name: z.string().max(100).describe("Team name for identification"),
  members: z
    .array(
      z.object({
        name: z.string().describe("Member display name (e.g. 'SecurityReviewer')"),
        agentType: z.string().describe("SubagentDefinition.type to use"),
        initialPrompt: z
          .string()
          .describe("Self-contained prompt for this member — include role, goal, context, scope"),
      }),
    )
    .min(1)
    .max(8)
    .describe("Team members to spawn (1-8)"),
});

export type TeamCreateInput = z.infer<typeof teamCreateInputSchema>;

export interface TeamCreateOutput {
  teamId: string;
  name: string;
  members: Array<{ id: string; name: string; agentType: string; status: string }>;
}

// ── team_dissolve ────────────────────────────────────────────────

export const teamDissolveInputSchema = z.object({
  teamId: z.string().describe("ID of the team to dissolve"),
});

export type TeamDissolveInput = z.infer<typeof teamDissolveInputSchema>;

export interface TeamDissolveOutput {
  teamId: string;
  status: "completed";
}

// ── team_task (discriminated union on `action` — write operations only) ──

const teamTaskCreateSchema = z
  .object({
    action: z.literal("create"),
    teamId: z.string().describe("Team to create the task in"),
    title: z.string().max(120).describe("Short task title"),
    description: z.string().describe("Detailed task description with all required context"),
    dependencies: z
      .array(z.string())
      .optional()
      .default([])
      .describe("IDs of tasks that must complete first"),
    assignedTo: z
      .string()
      .optional()
      .describe("Member ID to pre-assign (leave empty for self-claim)"),
  })
  .describe("Create a new task in the team's shared list. Available to both Lead and Members.");

const teamTaskClaimSchema = z
  .object({
    action: z.literal("claim"),
    teamId: z.string().describe("Team context"),
    taskId: z.string().describe("ID of the claimable task to claim"),
  })
  .describe(
    "Member: claim an available task. Lead cannot claim (no memberId) — throws if called from Lead.",
  );

const teamTaskCompleteSchema = z
  .object({
    action: z.literal("complete"),
    taskId: z.string().describe("ID of the task being completed"),
    summary: z.string().describe("1-3 sentence summary of deliverables"),
    artifactPaths: z.array(z.string()).describe("Absolute paths of files produced"),
  })
  .describe(
    "Member: submit completed work with summary + artifact paths. Lead doesn't complete tasks — throws if called from Lead.",
  );

export const teamTaskInputSchema = z.discriminatedUnion("action", [
  teamTaskCreateSchema,
  teamTaskClaimSchema,
  teamTaskCompleteSchema,
]);

export type TeamTaskInput = z.infer<typeof teamTaskInputSchema>;

// Variant-specific output shapes (kept as TS types — AI SDK doesn't enforce output schemas).
export type TeamTaskCreateOutput = {
  action: "create";
  taskId: string;
  title: string;
  status: string;
};

export type TeamTaskClaimOutput = {
  action: "claim";
  taskId: string;
  title: string;
  description: string;
  status: "in_progress";
};

export type TeamTaskCompleteOutput = {
  action: "complete";
  taskId: string;
  title: string;
  status: "completed";
};

export type TeamTaskOutput = TeamTaskCreateOutput | TeamTaskClaimOutput | TeamTaskCompleteOutput;

// ── team_status — read team-wide state ───────────────────────────

export const teamStatusInputSchema = z.object({
  teamId: z.string().describe("Team to query"),
  waitForChangeMs: z
    .number()
    .int()
    .min(0)
    .max(300_000)
    .optional()
    .default(30_000)
    .describe(
      "Long-poll: block until any team state change (task claimed/completed, member status change, message), or timeout. Pass 0 for an immediate snapshot. Lead default 30000ms — use this to avoid wasteful polling loops. Member calls are forced to 0 (snapshot only) so they don't burn a step waiting.",
    ),
});

export type TeamStatusInput = z.infer<typeof teamStatusInputSchema>;

export interface TeamStatusOutput {
  teamId: string;
  name: string;
  status: string;
  members: Array<{
    id: string;
    name: string;
    status: string;
    agentType: string;
    /** TeamTask.id currently in_progress for this member (if any) — drives Card "working on X" */
    currentTaskId?: string;
  }>;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    assignedTo?: string;
    resultSummary?: string;
    /** Populated when status === "failed" — surfaced to Lead so it can act */
    failureReason?: string;
  }>;
  pendingMessages: number;
}

// ── team_message ─────────────────────────────────────────────────

export const teamMessageInputSchema = z.object({
  teamId: z.string().describe("Team context"),
  to: z.string().describe("Recipient member ID, member name, or 'broadcast'"),
  content: z.string().describe("Message content — be concise and actionable"),
});

export type TeamMessageInput = z.infer<typeof teamMessageInputSchema>;

export interface TeamMessageOutput {
  delivered: boolean;
  recipientCount: number;
}

// ── Base config (for ServerToolConfig spread) ────────────────────

// The "team" config key spans 4 tool names; teamBaseConfig is just the
// minimum BaseToolConfig the server registry needs (name + a placeholder
// input schema — actual schemas are looked up per tool name at createTools).
// The schema is typed as TeamCreateInputSchema purely so TS is happy; the
// runtime cast lets us reuse the same BaseToolConfig generic across team_*
// variants without inventing 4 separate base configs.
export const teamBaseConfig: BaseToolConfig<typeof teamCreateInputSchema> = {
  name: TOOL_NAME_TEAM as typeof TOOL_NAME_TEAM_CREATE,
  inputSchema: teamCreateInputSchema,
};

// Public name → schema lookup for any callsite that needs to round-trip
// (e.g. compaction's switch in backend, UI rendering helpers).
export const TEAM_TOOL_NAMES = {
  TEAM_CREATE: "team_create",
  TEAM_DISSOLVE: "team_dissolve",
  TEAM_TASK: "team_task",
  TEAM_STATUS: "team_status",
  TEAM_MESSAGE: "team_message",
} as const;
