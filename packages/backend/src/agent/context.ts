import { z } from "zod";

import type { DataPartEventType, DataParts } from "@zapvol/common";
import type { TodoItem } from "@zapvol/common/tools/write-todos.tool";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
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
 *   After Lead invokes spawn_team: `spawnToolCallId` is set so team-execution can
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
  /** spawn_team toolCallId — set when Lead invokes spawn_team, used by execution to route events */
  spawnToolCallId?: string;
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
     * Current context size in tokens — snapshot of the prompt size at the most
     * recent LLM call. Single source of truth for compaction budget decisions.
     *
     * Value is `step.usage.totalTokens` (= inputTokens + outputTokens) from AI SDK.
     * Why totalTokens and not inputTokens:
     *   Next step's prompt ≈ current step's input + current step's output +
     *                        tool results from this step.
     *   `totalTokens` covers the first two terms; only tool results lag (they'll
     *   be picked up on the step after next via its own `step.usage`).
     *   Using `inputTokens` alone would systematically miss output tokens that
     *   become part of the next prompt.
     *
     * Seeded at round start from `CompactionCheckpoint.contextTokens` (prior round's
     * final value — same name on purpose, checkpoint is just a frozen snapshot of
     * this live field at round boundary). Updated by `onStepFinish` with
     * `step.usage.totalTokens` after every LLM call. Read by:
     *   - `compact()` via `CompactionDeps.getContextTokens()` — primary budget input
     *   - `experimental_onToolCallFinish` precompact hooks — for step-level triggers
     *   - UI telemetry — live context gauge
     */
    contextTokens: z
      .number()
      .optional()
      .describe("Current context size (≈ next prompt tokens); updated each step via onStepFinish"),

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
          ? data.reminders.map((r) => `<system-reminder>\n${r}\n</system-reminder>`).join("\n")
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
