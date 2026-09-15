/**
 * Agent Team tools — shared definitions (input schemas + output types).
 *
 * The "team" config key exposes 5 tool names, ALL visible to both Lead and Member:
 *   team_create        — Lead declares the entire DAG (members + dependsOn) in one shot
 *   team_dissolve      — Lead tears down team + aborts member streams
 *   team_replan        — Lead revises delivered work or replaces failed branches
 *   team_status        — Snapshot of team-wide state (member-centric, no UUIDs)
 *   team_send_message  — Send to member name / "Lead" / "broadcast" (fire-and-forget)
 *
 * Design invariants for LLM-facing schemas:
 *  1. **No UUIDs.** Lead/Member reference members by `name`. Task identifier is
 *     implicit (each member has at most one in_progress task at a time).
 *  2. **No `teamId`.** A conversation has one active team; framework infers from ctx.
 *  3. **Single declaration site.** The DAG is set up in team_create, not assembled
 *     across turns. team_replan replaces failed nodes; no incremental task creation.
 *  4. **Delivery is the generic `complete` tool** (not a team-specific action).
 *
 * Role enforcement lives inside each tool's `execute` (throws on misuse), NOT in
 * the tool set — keeps the tool block stable across roles so prompt-cache structure
 * doesn't drift between Lead and Member contexts.
 */

import { z } from "zod";

import { TOOL_NAME_TEAM, TOOL_NAME_TEAM_CREATE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ── Shared sub-schemas ───────────────────────────────────────────

/**
 * Single member declaration — used by both team_create.members[] and
 * team_replan.add[]. The schema is identical so Lead reuses one mental model.
 */
const memberDeclarationSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(60)
    .describe(
      "Unique member name within this team (e.g. 'SecurityReviewer'). Used as identifier in dependsOn / " +
        "team_send_message / team_replan.cancel. Must be unique across the team's ENTIRE history (including " +
        "past cancelled / failed members) — names are never reused.",
    ),
  agentType: z.string().describe("SubagentDefinition.type — which agent role to spawn (e.g. 'code-reviewer')."),
  title: z
    .string()
    .max(120)
    .describe("Short label for this member's task — shown in UI / logs (e.g. 'Audit auth middleware')."),
  prompt: z
    .string()
    .describe(
      "Self-contained task brief. Member sees ONLY this text as its initial context (no conversation history). " +
        "Pack role, goal, all required facts, expected deliverables (files), and scope boundaries.",
    ),
  dependsOn: z
    .array(z.string())
    .optional()
    .describe(
      "Other member names this member's task waits on. The member starts only when ready; its task " +
        "is `blocked` until ALL listed members complete their initial tasks; then it auto-transitions to `claimable` " +
        "and the member is woken. Omit / empty for members whose work has no upstream dependency.",
    ),
});

// ── team_create ──────────────────────────────────────────────────

export const teamCreateInputSchema = z.object({
  name: z.string().max(100).describe("Team name for identification"),
  intent: z
    .string()
    .max(280)
    .optional()
    .describe(
      "One-line summary of what the user is actually asking for — including sub-goals they implied but did not " +
        "spell out. Shown to the user as the dispatch headline (the routing card), so write it in the USER'S " +
        "language, not English by default.",
    ),
  members: z
    .array(memberDeclarationSchema)
    .min(1)
    .max(8)
    .describe(
      "Team roster + task graph in one declaration (1-8 members). Each member is automatically pre-assigned ONE " +
        "task (its title + prompt). Use `dependsOn` to express ordering — the framework topologically sorts and " +
        "rejects cycles. Members without dependsOn run in parallel.",
    ),
  output_language: z
    .string()
    .optional()
    .describe(
      "Language for all members' user-facing deliverables and summaries (e.g. 'Chinese', 'English'). Set to the " +
        "language you are serving the user in — members have no conversation history and the framework wraps their " +
        "briefs in English scaffolding, so without this they may deliver in the wrong language. Applies team-wide. " +
        "Omit only when every member brief is already unambiguously in that language.",
    ),
});

export type TeamCreateInput = z.infer<typeof teamCreateInputSchema>;

export interface TeamCreateOutput {
  /**
   * Framework-internal team identifier. **DO NOT reference this in any tool call** —
   * all team_* tools resolve the active team from context. This field exists for
   * the UI layer to key its live state store; treat it as bookkeeping.
   */
  teamId: string;
  name: string;
  /**
   * One-line intent summary echoed from input — the recognized "what the user
   * wants", rendered as the routing card's headline. Optional (Lead may omit it
   * for trivial dispatches).
   */
  intent?: string;
  /**
   * Server-side team creation timestamp (epoch ms). Persisted as part of the
   * tool output so that on cold-open of an old conversation the UI knows the
   * team's real birth time instead of resetting "X ago" to mount-time. Live
   * WS events still bump the store's `lastActivityAt` past this when actual
   * activity occurs. Framework-internal — Lead never references it.
   */
  createdAt: number;
  /**
   * Per-member status snapshot at creation. `workStatus` is "in_progress" when the
   * member has no dependsOn, "blocked" when it's waiting for upstream completion.
   *
   * The `id` field is framework-internal (UI store keying). Lead references members
   * by `name` in all subsequent tool calls — never by `id`.
   */
  members: Array<{
    /** Framework-internal member id. DO NOT pass this to any tool — always use `name`. */
    id: string;
    name: string;
    agentType: string;
    status: string;
    workTitle: string;
    workStatus: string;
    dependsOn: string[];
  }>;
}

// ── team_dissolve ────────────────────────────────────────────────

export const teamDissolveInputSchema = z
  .object({
    reason: z.string().max(280).optional().describe("Optional short reason for dissolution. Logged for audit."),
  })
  .describe("Dissolve the current team. No teamId — there is at most one active team per conversation.");

export type TeamDissolveInput = z.infer<typeof teamDissolveInputSchema>;

export interface TeamDissolveOutput {
  status: "completed";
}

// ── team_replan ──────────────────────────────────────────────────

export const teamReplanInputSchema = z
  .object({
    cancel: z
      .array(z.string())
      .optional()
      .describe(
        "Member names to remove. Cancels the member (status=cancelled), marks its open tasks cancelled, and " +
          "recursively cancels every downstream task that depended on them. Use after a failure to clear the broken " +
          "branch before reattaching with `add`.",
      ),
    add: z
      .array(memberDeclarationSchema)
      .optional()
      .describe(
        "New members to spawn — same schema as team_create.members[]. Names must NOT collide with any existing " +
          "member name (including cancelled/failed). dependsOn may reference active members.",
      ),
    revise: z
      .array(
        z.object({
          name: z
            .string()
            .min(1)
            .max(60)
            .describe("Existing member name whose delivered logical task must be revised."),
          instruction: z
            .string()
            .min(1)
            .max(4000)
            .describe("New facts or correction request to apply to the member's previous delivery."),
        }),
      )
      .optional()
      .describe(
        "Reopen an existing member's completed logical task as its next revision. The same member is woken with " +
          "its previous delivery plus this instruction. Completed downstream tasks are marked stale and revised in " +
          "DAG order after their updated dependencies arrive. Use a new member for unrelated work.",
      ),
    output_language: z
      .string()
      .optional()
      .describe(
        "Language for the added members' deliverables (e.g. 'Chinese', 'English') — same meaning as in team_create. " +
          "Set to the language you are serving the user in. Applies to `add` members' briefs. Omit only when their " +
          "briefs are already unambiguously in that language.",
      ),
  })
  .describe(
    "Replan for the Lead. Changes apply sequentially; inspect team_status after an error before retrying. Revise delivered work in place, or cancel + add replacement branches; " +
      "topological sort + cycle detection runs over additions before any DB write.",
  );

export type TeamReplanInput = z.infer<typeof teamReplanInputSchema>;

export interface TeamReplanOutput {
  cancelled: string[];
  added: string[];
  revised: string[];
}

// ── team_status — read team-wide state ───────────────────────────

export const teamStatusInputSchema = z
  .object({})
  .describe(
    "Snapshot of the current team. No parameters — there is at most one active team per conversation. " +
      "Single call per turn; second call throws (this limit prevents polling; other members may still change state).",
  );

export type TeamStatusInput = z.infer<typeof teamStatusInputSchema>;

/**
 * Member-centric view: every task hangs under its assigned member as `work`.
 *
 * `name` is the only identifier Lead should reference in tool calls. The
 * `teamId` / `id` / `taskId` fields are framework-internal (used by the UI
 * layer to key its live state store and to match WS state-update events) —
 * Lead must never pass them to any tool.
 */
export interface TeamStatusOutput {
  /** Framework-internal. DO NOT reference. */
  teamId: string;
  name: string;
  status: string;
  members: Array<{
    /** Framework-internal member id. DO NOT pass to any tool — always use `name`. */
    id: string;
    name: string;
    agentType: string;
    status: string;
    /** Current/most-recent task assigned to this member. */
    work?: {
      /** Framework-internal task id. DO NOT reference. */
      taskId: string;
      title: string;
      status: string;
      revision: number;
      revisionInstruction?: string;
      /** Other member names this work is gated on. */
      dependsOn: string[];
      /** Filled when work.status === "completed" — member's summary text. */
      summary?: string;
      /**
       * Filled when work.status === "completed" — file paths in the parent
       * workspace (already translated from member scope). Lead can read_file
       * each directly.
       */
      artifactPaths?: string[];
      /** Filled when work.status === "failed" — surfaced so Lead can replan. */
      failureReason?: string;
    };
  }>;
  pendingMessages: number;
}

// ── team_send_message ────────────────────────────────────────────

export const teamSendMessageInputSchema = z.object({
  wait_for_reply: z
    .boolean()
    .optional()
    .describe(
      "Member only: send this question and end the current run while keeping your task unfinished. " +
        "Use when you cannot proceed without a reply; save progress in files and include paths in the message. " +
        "A later incoming message wakes you. Do not call complete or issue other work in the same step.",
    ),
  to: z
    .string()
    .describe(
      "Recipient — a member name (e.g. 'SecurityReviewer'), 'Lead' (alias for the lead), or 'broadcast' " +
        "(every other member).",
    ),
  content: z
    .string()
    .max(4000)
    .describe(
      "Message content. Fire-and-forget: persisted to the recipient's inbox and delivered on their next " +
        "prepareStep (or via wake if they're idle). Sender does NOT block; if you want a reply, end your turn " +
        "and the wake-bridge will fire you again when one arrives.",
    ),
});

export type TeamSendMessageInput = z.infer<typeof teamSendMessageInputSchema>;

export interface TeamSendMessageOutput {
  delivered: true;
  recipientCount: number;
  /**
   * Sender / recipient roles — let the UI render the message's collaboration
   * LANE: a member→member message is horizontal peer collaboration (rendered in
   * the peer hue), anything touching the coordinator is vertical (primary hue).
   * `toRole` is "broadcast" for a team-wide send.
   */
  fromRole: "coordinator" | "member";
  toRole: "coordinator" | "member" | "broadcast";
}

// ── Base config (for ServerToolConfig spread) ────────────────────

// The "team" config key spans 5 tool names; teamBaseConfig is the minimum
// BaseToolConfig the server registry needs (name + a placeholder input schema —
// actual schemas are looked up per tool name at createTools).
export const teamBaseConfig: BaseToolConfig<typeof teamCreateInputSchema> = {
  name: TOOL_NAME_TEAM as typeof TOOL_NAME_TEAM_CREATE,
  inputSchema: teamCreateInputSchema,
};
