import { z } from "zod";

import type { DataPartEventType, DataParts } from "@zapvol/common";
import type { TodoItem } from "@zapvol/common/tools/write-todos.tool";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { KanbanServiceInstance } from "../services/kanban-service";
import type { ToolDiscoveryPool } from "./tool-discovery";
import type { SubagentDefinition, SubagentExecution } from "./types";

// ============================================================================
// StreamWriter — transport-agnostic event output interface
// ============================================================================

/**
 * Transport-agnostic writer for sending data events from the backend agent to the client.
 *
 * Business layer injects the concrete implementation:
 * - SSE: wraps UIMessageStreamWriter
 * - WS: wraps wsRoom.broadcast()
 * - Desktop: wraps IPC send
 */
export interface StreamWriter {
  write(event: { type: `data-${string}`; data: unknown; transient?: boolean }): void;
}

// ============================================================================
// TeamContext — Agent Team identity (services live in team-registry, not here)
// ============================================================================

/**
 * Per-call team identity carried on ZapvolContext.
 *
 * Existence of `ctx.team` ⇔ team feature is enabled for this agent run.
 *   Lead context: `{}` (no memberId/teamId yet)
 *   Member context: `{ memberId, teamId }`
 *   After Lead invokes team_create: `spawnToolCallId` is set so team-execution can
 *   route per-member status events back to the same client card.
 *
 * Service instances (coordinator, execution) are NOT here — they're process-wide
 * singletons resolved via `teamServicesRegistry.get()` from the team-registry. Mixing
 * per-call identity with singleton service references was the old design's mistake.
 */
export interface TeamContext {
  /** Member ID — set for member agents, absent for Lead */
  memberId?: string;
  /** Team ID — set for member agents, absent for Lead */
  teamId?: string;
  /**
   * Lead agent ID — set for Lead context only. Carried into team_create so
   * the team row records which conversation agent is the Lead, enabling the
   * team-wake-bridge to address the right agent when waking. Absent for
   * Member context.
   */
  leadAgentId?: string;
  /** team_create toolCallId — set when Lead invokes team_create, used by execution to route events */
  spawnToolCallId?: string;
  /**
   * Per-run counter of `team_status` invocations.
   *
   * AI SDK keeps the same `tools` map across every step within one
   * `runAgentTurn` / `streamText` call. Without a runtime cap the model can
   * sit in a `status → step → status → step` loop until `stopWhen` fires —
   * observed in the wild as 30+ identical `team_status` cards in a single
   * Lead wake turn. The team_status execute increments this and throws on
   * the second+ call so the LLM is forced to either take an action or end
   * the turn. Reset is implicit: a new run creates a new TeamContext.
   */
  statusCallsThisRun?: number;
}

// ============================================================================
// ZapvolContext schemas — validates input & injects methods
// ============================================================================

/**
 * ZapvolContext schemas — the runtime context for agent execution.
 *
 * Lives in the backend agent module (not common) because it contains behavior (methods).
 * Business layer creates via zapvolContextSchema.parse({ taskId, userId, sandbox, writer }).
 *
 * Used by: create-agent, agent-round, tools, prompt-registry.
 */
export const zapvolContextSchema = z
  .object({
    // Identity (required)
    taskId: z.string().describe("Task or conversation ID for logging, tracking, and persistence"),
    userId: z.string().describe("Authenticated user ID for permission checks and billing"),
    sandbox: z.custom<ISandbox>().describe("Sandbox instance providing file ops, shell, code execution"),
    memorySandbox: z
      .custom<ISandbox>()
      .optional()
      .describe("Persistent memory sandbox for cross-session memory storage"),
    browserBridge: z
      .custom<BrowserBridge>()
      .optional()
      .describe("Per-user bridge to the Zapvol Browser Extension; presence enables the `browser` tool"),
    waitAndResume: z
      .custom<(input: { delaySeconds: number; prompt: string }) => Promise<{ scheduleId: string; willRunAt: Date }>>()
      .optional()
      .describe("Per-request wait-and-resume closure; presence enables the `wait_and_resume` tool"),
    kanbanService: z
      .custom<KanbanServiceInstance>()
      .optional()
      .describe("Kanban CRUD service; presence enables the `kanban_*` tool group"),

    // Environment (defaults provided)
    time: z
      .date()
      .default(() => new Date())
      .describe("Current time snapshot for prompt injection"),
    workspace: z
      .string()
      .default("/workspace")
      .describe("Workspace root path, resolved from sandbox after ensureReady()"),
    timezone: z.string().default("Asia/Shanghai").describe("User timezone for date formatting in prompts"),

    // Runtime state (mutable during execution)
    reminders: z.array(z.string()).default([]).describe("System reminders injected into last user message each step"),
    writer: z.custom<StreamWriter>().optional().describe("Stream writer for pushing events to client (SSE/WS/IPC)"),
    todos: z
      .custom<TodoItem[]>()
      .optional()
      .describe("Active todo items from write_todos tool, blocks premature completion"),
    /**
     * Snapshot of `step.usage.totalTokens` from the last LLM call (= inputTokens +
     * outputTokens). Single source of truth for compaction budget decisions.
     *
     * **Not strictly "context size" or "prompt size"** — value includes the assistant's
     * output tokens (which become next prompt's input) but does NOT include new tool
     * results produced this step (they lag by one step, picked up via next step's
     * `step.usage`). Used as a fast estimate of next prompt size; undershoots by
     * the new tool results, which is acceptable.
     *
     * Why totalTokens and not inputTokens:
     *   Next step's prompt ≈ current step's input + current step's output +
     *                        tool results from this step.
     *   `totalTokens` covers the first two terms; only tool results lag.
     *   Using `inputTokens` alone would systematically miss output tokens that
     *   become part of the next prompt.
     *
     * Seeded at round start from `CompactionCheckpoint.lastStepTotalTokens` (prior
     * round's final value — checkpoint is a frozen snapshot of this live field at
     * round boundary). Updated by `onStepFinish` with `step.usage.totalTokens` after
     * every LLM call. Read by:
     *   - `compact()` via `CompactionDeps.getLastStepTotalTokens()` — primary budget input
     *   - `experimental_onToolCallFinish` tool-precompact hooks — for step-level triggers
     *   - UI telemetry — live context gauge
     */
    lastStepTotalTokens: z
      .number()
      .optional()
      .describe("step.usage.totalTokens from last LLM call; updated each step via onStepFinish"),

    // Subagent (business layer injects, task tool consumes)
    subagentDefs: z
      .custom<SubagentDefinition[]>()
      .default([])
      .describe("Available subagent definitions resolved from DB agents + tier config"),
    subagentExecutions: z
      .custom<SubagentExecution[]>()
      .default([])
      .describe("Execution records from completed subagent runs for token tracking and billing"),

    // MCP tool deferral — present when MCP tool schemas exceed context window threshold
    toolDiscovery: z
      .custom<ToolDiscoveryPool>()
      .optional()
      .describe("MCP tool discovery pool — tracks which MCP tools have been discovered via tool_search"),

    // Agent Team feature surface — present iff team tier is enabled.
    // Lead context: { coordinator, execution }
    // Member context: { coordinator, memberId, teamId }
    // After Lead invokes spawn_team, `spawnToolCallId` is set so team-execution can
    // route per-member status events back to the spawn_team card on the client.
    team: z
      .custom<TeamContext>()
      .optional()
      .describe(
        "Agent Team feature — coordinator, execution callback, member identity. Absent unless team tier is enabled.",
      ),

    // Effective tool keys for the current agent run — populated in create-agent
    // after capability filtering. Read by the skill subsystem (3.4 A gating)
    // to decide which skills' `allowed-tools` are satisfied.
    toolKeys: z
      .custom<readonly string[]>()
      .optional()
      .describe(
        "Effective tool keys after capability filtering — set by create-agent for downstream gating decisions.",
      ),

    // Per-user kill switch for the entire skill subsystem (3.3). When true,
    // view_skill's prompt() returns "" and createTools() returns {}; the model
    // sees neither L1 list nor a callable tool. Final tripwire — overrides
    // every other policy decision.
    skillKillSwitch: z
      .boolean()
      .optional()
      .describe("Global skill kill switch — when true, hide L1 list and remove view_skill tool from the agent's view."),

    // User-explicit skill activation cache — set on first round by
    // `injectUserSkills`, reused by subsequent rounds to avoid re-running
    // file IO + deps install + audit emission. Type-erased here to keep the
    // schema tight; the populating module narrows on assignment.
    userSkillsCache: z
      .custom<{ reminders: string[]; failures: { skillName: string; code: string; reason: string }[] }>()
      .optional()
      .describe("Cached resolution of user-explicit `/skill-name` activations; populated on the first round only."),
  })
  .transform((data) => {
    // Mutate data directly — avoids spread copy so field writes (e.g. ctx.todos = ...)
    // are visible to closures (addReminder, getRemindersText, etc.)
    return Object.assign(data, {
      addReminder(reminder: string) {
        data.reminders.push(reminder);
      },

      clearReminders() {
        data.reminders = [];
      },

      getRemindersText(): string {
        return data.reminders.length > 0
          ? data.reminders.map((r) => `<task_reminder>\n${r}\n</task_reminder>`).join("\n")
          : "";
      },

      getFormattedTime(): string {
        return data.time.toLocaleString("zh-CN", { hour12: false });
      },

      /**
       *
       * @param event
       * @param eventData
       * @param transient
       */
      write<T extends DataPartEventType>(event: T, eventData: DataParts[T], transient: boolean = false) {
        if (!data.writer) return;
        data.writer.write({ type: `data-${event}`, data: eventData, transient });
      },

      /**
       * 瞬时数据，不被持久化
       * @param event
       * @param eventData
       */
      writeTransient<T extends DataPartEventType>(event: T, eventData: DataParts[T]) {
        if (!data.writer) return;
        data.writer.write({ type: `data-${event}`, data: eventData, transient: true });
      },

      getSubagentDef(type: string): SubagentDefinition | undefined {
        return data.subagentDefs.find((d) => d.type === type);
      },
    });
  });

/**
 * ZapvolContext — inferred from zapvolContextSchema (single source of truth).
 */
export type ZapvolContext = z.infer<typeof zapvolContextSchema>;
