import { z } from "zod";

import type { DataPartEventType, DataParts } from "@zapvol/common";
import type { TodoItem } from "@zapvol/common/tools/write-todos.tool";

import type { BrowserBridge } from "../infra/browser-bridge";
import type { ISandbox } from "../infra/sandbox";
import type { CompactionRepository } from "../repositories/compaction-repository";
import type { TaskBudgetRepository } from "../repositories/task-budget-repository";
import type { ToolCompactionRepository } from "../repositories/tool-compaction-repository";
import type { SnapshotRepository } from "./compaction/v3/snapshot-store";
import type { KanbanService } from "../services/kanban-service";
import type { MemoryService } from "./memory";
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
// Task reminder protocol — `<task_reminder>` 序列化(单一来源)
// ============================================================================

/**
 * 把 `body` 包进 `<task_reminder>...</task_reminder>` —— agent 级 runtime-authoritative
 * 提示协议的唯一序列化点。标签字面量在三大 system prompt 里声明,模型视其为权威,不触发
 * "疑似 prompt injection"反射。
 *
 * 不是 compaction 专属。consumer:`getRemindersText`(本文件,per-step reminders)、
 * `inject-user-skills`(skill 激活回执)、`write-todos.tool`(阶段提示)、compaction framework summary。
 */
export function wrapTaskReminder(body: string): string {
  return `<task_reminder>\n${body}\n</task_reminder>`;
}

// ============================================================================
// TeamContext — Agent Team identity (services live in team-registry, not here)
// ============================================================================

/**
 * Per-call team identity carried on ZapvolContext.
 *
 * Existence of `ctx.team` ⇔ team feature is enabled for this agent run.
 * Lead context: `{}` (no memberId/teamId yet; leadAgentId may be set)
 * Member context: `{ memberId, teamId, memberName }`
 * After Lead invokes team_create: `spawnToolCallId` is set so team-execution can
 * route per-member status events back to the same client card.
 *
 * Service instances (coordinator, execution) are NOT here — they're process-wide
 * singletons resolved via `teamServicesRegistry.get()` from the team-registry. Mixing
 * per-call identity with singleton service references was the old design's mistake.
 *
 * Note on workspace: all members of a team share the Lead's sandbox and
 * workspace path 1:1 — no per-member subdirectory wrapping. Coordination
 * happens by filename (the Lead's task brief should specify the output
 * filename for each member). Cross-member reads work directly: any
 * artifact path emitted by `complete` is a workspace-absolute path the
 * receiving member can read_file verbatim, with no translation hop.
 *
 * Rationale: when C dependsOn [A, B], C needs to read both upstream
 * deliverables. Per-member subdirectories would force C to juggle two
 * different UUID-bearing paths just to do its work — LLMs lose on this
 * (mistyped paths, prompt-bloat with N members). Flat workspace +
 * filename discipline is simpler for the LLM to reason about.
 */
export interface TeamContext {
  /** Member ID — set for member agents, absent for Lead */
  memberId?: string;
  /** Team ID — set for member agents, absent for Lead */
  teamId?: string;
  /**
   * Member name — set for member agents. Used by prompt injection and as the
   * human-readable identifier in messages / audit. Distinct from memberId
   * which is the DB UUID.
   */
  memberName?: string;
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
   * `runAgentLoop` / `streamText` call. Without a runtime cap the model can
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
 * Used by: agent-loop, tools, prompt-builder.
 */
/**
 * ToolDeps —— 各 tool 按需消费的注入能力。
 *
 * 与 `sandbox` 区分:sandbox 是基础设施(file ops / compaction storage / exec),
 * 全程被 agentLoop / compaction / prompt assembly 使用;toolDeps 是 per-tool
 * 能力,tier 不开某 tool 时对应字段就是 undefined,tool 在 capability filtering
 * 阶段被剔除。
 *
 * "presence enables the X tool" 是这一组的统一语义。
 */
const toolDepsSchema = z.object({
  memoryService: z
    .custom<MemoryService>()
    .optional()
    .describe("Cross-session memory logic layer (owns its storage backend); presence enables the memory tool group"),
  browserBridge: z
    .custom<BrowserBridge>()
    .optional()
    .describe("Per-user bridge to the Zapvol Browser Extension; presence enables the `browser` tool"),
  waitAndResume: z
    .custom<(input: { delaySeconds: number; prompt: string }) => Promise<{ scheduleId: string; willRunAt: Date }>>()
    .optional()
    .describe("Per-request wait-and-resume closure; presence enables the `wait_and_resume` tool"),
  kanbanService: z
    .custom<KanbanService>()
    .optional()
    .describe("Kanban CRUD service; presence enables the `kanban_*` tool group"),
  subagentDefs: z
    .custom<SubagentDefinition[]>()
    .default([])
    .describe("Available subagent definitions resolved from DB agents + tier config; consumed by `task` tool"),
  compactionRepo: z
    .custom<CompactionRepository>()
    .optional()
    .describe("compaction repo (per-env PG/SQLite); presence enables the `view_turn` tool"),
  toolCompactionRepo: z
    .custom<ToolCompactionRepository>()
    .optional()
    .describe("durable per-toolCallId compacted-tool-part store; backs createToolCompactor"),
  snapshotRepo: z
    .custom<SnapshotRepository>()
    .optional()
    .describe("durable content-addressed v3 snapshot store; backs createSnapshotStore (v3 cross-turn restore)"),
  taskBudgetRepo: z
    .custom<TaskBudgetRepository>()
    .optional()
    .describe(
      "per-task compaction-budget snapshot writer (server-only admin telemetry); undefined on desktop / " +
        "isolated paths → snapshot write skipped",
    ),
});

export const zapvolContextSchema = z
  .object({
    // ════════════════════════════════════════════════════════════════════════
    // ① Identity —— Phase 2 setup-time required;全程不变。
    // ════════════════════════════════════════════════════════════════════════
    taskId: z.string().describe("Task or conversation ID for logging, tracking, and persistence"),
    userId: z.string().describe("Authenticated user ID for permission checks and billing"),

    // ════════════════════════════════════════════════════════════════════════
    // ② Capabilities —— sandbox 是基础设施(全程使用);toolDeps 是 per-tool
    // 按需消费的注入能力(详见 toolDepsSchema)。
    // ════════════════════════════════════════════════════════════════════════
    sandbox: z.custom<ISandbox>().describe("Sandbox instance providing file ops, shell, code execution"),
    toolDeps: toolDepsSchema.default(() => ({ subagentDefs: [] })).describe("Per-tool injected capabilities"),

    // ════════════════════════════════════════════════════════════════════════
    // ③ Environment —— Phase 2 setup defaults,Phase 3 prompt assembly 时读一次。
    // ════════════════════════════════════════════════════════════════════════
    time: z
      .date()
      .default(() => new Date())
      .describe("Current time snapshot for prompt injection"),
    workspace: z
      .string()
      .default("/workspace")
      .describe("Workspace root path, resolved from sandbox after ensureReady()"),
    timezone: z.string().default("Asia/Shanghai").describe("User timezone for date formatting in prompts"),

    // ════════════════════════════════════════════════════════════════════════
    // ④ Stream wiring —— Phase 2 setup-time 给,Phase 5 流跑起来才写。
    // ════════════════════════════════════════════════════════════════════════
    writer: z.custom<StreamWriter>().optional().describe("Stream writer for pushing events to client (SSE/WS/IPC)"),

    // ════════════════════════════════════════════════════════════════════════
    // ⑤ Runtime scratch —— Phase 3 / Phase 5 由 prepareStep / onStepEnd / tool
    // runtime mutate;setup-time 可为空,跑起来后才有意义。
    // ════════════════════════════════════════════════════════════════════════
    reminders: z.array(z.string()).default([]).describe("System reminders injected into last user message each step"),
    todos: z
      .custom<TodoItem[]>()
      .optional()
      .describe("Active todo items from write_todos tool, blocks premature completion"),
    subagentExecutions: z
      .custom<SubagentExecution[]>()
      .default([])
      .describe("Execution records from completed subagent runs for token tracking and billing"),
    toolDiscovery: z
      .custom<ToolDiscoveryPool>()
      .optional()
      .describe("MCP tool discovery pool — tracks which MCP tools have been discovered via tool_search"),
    toolKeys: z
      .custom<readonly string[]>()
      .optional()
      .describe("Effective tool keys after capability filtering — set by agent-loop for downstream gating decisions."),
    userSkillsCache: z
      .custom<{
        key: string;
        value: { activated: string[]; failures: { skillName: string; code: string; reason: string }[] };
      }>()
      .optional()
      .describe(
        "Cached validation result of user-explicit `/skill-name` activations (key = skill list + skills-disabled state, " +
          "value = names + failure reasons, no content); populated on the first turn only. SKILL.md content is NOT " +
          "cached here — it's loaded by the model via view_skill.",
      ),

    // ════════════════════════════════════════════════════════════════════════
    // ⑥ Feature surfaces / flags —— 按 tier 或 feature flag 启用。
    // ════════════════════════════════════════════════════════════════════════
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
    /**
     * Vision stub: global off-switch for the skill subsystem. When true,
     * `view_skill.prompt()` returns "" and `createTools()` returns {}; user-explicit
     * `/skill-name` activations all fail with `skills_disabled`. Emergency override —
     * the final tripwire that overrides every other skill policy decision.
     *
     * **Not currently wired** — no production code sets this field; all reads fall
     * back to `false` (skill subsystem always on). Reserved for a future per-user
     * disable via admin setting / feature flag.
     */
    skillsDisabled: z
      .boolean()
      .optional()
      .describe(
        "When true, disable the skill subsystem — hide the L1 list and remove view_skill from the agent's view.",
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
        return data.reminders.length > 0 ? data.reminders.map((r) => wrapTaskReminder(r)).join("\n") : "";
      },

      write<T extends DataPartEventType>(event: T, eventData: DataParts[T], transient: boolean = false) {
        if (!data.writer) return;
        data.writer.write({ type: `data-${event}`, data: eventData, transient });
      },

      /** 瞬时事件,不持久化到 message parts。 */
      writeTransient<T extends DataPartEventType>(event: T, eventData: DataParts[T]) {
        if (!data.writer) return;
        data.writer.write({ type: `data-${event}`, data: eventData, transient: true });
      },

      getSubagentDef(type: string): SubagentDefinition | undefined {
        return data.toolDeps.subagentDefs.find((d) => d.type === type);
      },
    });
  });

/**
 * ZapvolContext — inferred from zapvolContextSchema (single source of truth).
 */
export type ZapvolContext = z.infer<typeof zapvolContextSchema>;
