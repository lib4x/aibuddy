/**
 * Agent Team tools — shared definitions (input schemas + output types).
 *
 * The "team" config key exposes 5 tool names, ALL visible to both Lead and Member:
 *   team_create    — Lead creates team + spawns initial members
 *   team_dissolve  — Lead tears down team + aborts member streams
 *   team_task      — task write operations (create / claim / complete)
 *   team_status    — read a snapshot of team-wide state (members + tasks +
 *                    pendingMessages). Snapshot-only on both roles —
 *                    members and Lead wake on cross-stream events via the
 *                    team-wake-bridge, not via in-stream long-poll.
 *   team_message   — DM to a member or broadcast
 *
 * Why team_status is separate from team_task: its scope is the whole team
 * (members + tasks + messages), not a single task; and it's a read+blocking
 * action, which doesn't compose with team_task's three write actions. Keeping
 * them split makes each tool's purpose unambiguous.
 *
 * Role enforcement lives inside each tool's `execute` (throws on misuse),
 * NOT in the tool set — keeps the tool block stable across roles so prompt-cache structure doesn't drift between Lead and Member contexts.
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
        title: z
          .string()
          .max(120)
          .describe(
            "Short title for this member's pre-assigned task — shown in team_status / completion events (e.g. 'Audit auth middleware')",
          ),
        initialPrompt: z
          .string()
          .describe(
            "Self-contained work brief — used as BOTH the member's first message AND the prompt of the team_task auto-created for them. Pack role + goal + context + scope here.",
          ),
      }),
    )
    .min(1)
    .max(8)
    .describe("Team members to spawn (1-8). Each gets a pre-assigned team_task in 'in_progress' status."),
});

export type TeamCreateInput = z.infer<typeof teamCreateInputSchema>;

export interface TeamCreateOutput {
  teamId: string;
  name: string;
  /**
   * Each entry includes the member row AND the team_task auto-created for it.
   * Lead receives taskId so it can reference the task in subsequent team_mail
   * or team_task action=create (e.g. inserting a dependency on a member's task).
   */
  members: Array<{
    id: string;
    name: string;
    agentType: string;
    status: string;
    taskId: string;
    taskTitle: string;
  }>;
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

// ── team_task — flat schema, action enum + per-action optional fields ──
//
// We avoid z.discriminatedUnion at the root because Anthropic / Bedrock /
// Vertex require the JSON Schema top-level to be `{ type: "object", ... }`.
// A root-level discriminated union serializes to `{ anyOf: [...] }` with no
// top-level type and is rejected with:
//   "tools.N.custom.input_schema.type: Field required"
//
// Trade-off: fields are loose (every field optional). Runtime validation in
// `team.tool.ts`'s execute() switch enforces which fields are required for
// each action — same guarantee, just enforced at runtime instead of by Zod.

export const teamTaskInputSchema = z
  .object({
    action: z
      .enum(["create", "claim", "complete"])
      .describe(
        "Which write operation. `create` — Lead or Member adds a task. `claim` — Member only, atomic. `complete` — Member only, submit deliverables.",
      ),

    // Used by: create, claim. NOT required for complete (taskId is enough).
    teamId: z.string().optional().describe("Team context. Required for action=create and action=claim."),

    // Used by: claim, complete.
    taskId: z.string().optional().describe("Existing task id. Required for action=claim and action=complete."),

    // Used by: create.
    title: z.string().max(120).optional().describe("Short task title. Required for action=create."),
    prompt: z
      .string()
      .optional()
      .describe("Task brief — what the assignee should do, with all required context. Required for action=create."),
    dependencies: z
      .array(z.string())
      .optional()
      .describe("Task ids that must complete first. Optional, action=create only."),
    assignedTo: z.string().optional().describe("Member id to pre-assign. Optional, action=create only."),

    // Used by: complete.
    summary: z.string().optional().describe("1-3 sentence summary of deliverables. Required for action=complete."),
    artifactPaths: z
      .array(z.string())
      .optional()
      .describe("Absolute paths of files produced. Required for action=complete."),
  })
  .describe(
    "Team task write operations. `action` selects the operation; fields are validated at runtime according to action.",
  );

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
  prompt: string;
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

// ── team_mail ────────────────────────────────────────────────────

export const teamMailInputSchema = z.object({
  teamId: z.string().describe("Team context"),
  to: z.string().describe("Recipient member ID, member name, or 'broadcast'"),
  content: z.string().describe("Message content — be concise and actionable"),
});

export type TeamMailInput = z.infer<typeof teamMailInputSchema>;

export interface TeamMailOutput {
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
  TEAM_MAIL: "team_mail",
} as const;
