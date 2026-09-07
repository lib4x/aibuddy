import { z } from "zod";

import type { DataPartEventType, DataParts } from "@aibuddy/common";
import type { PlanState } from "@aibuddy/common/tools/plan.tool";
import type { TodoItem } from "@aibuddy/common/tools/write-todos.tool";
import type { UsageSource } from "@aibuddy/ai";
import type { ISandbox } from "@aibuddy/sandbox";
// Tool-facing contract types (ToolContext + its team/run-scope/subagent shapes) + tool-discovery
// live in @aibuddy/tool now; RuntimeContext (below) structurally satisfies ToolContext.
import type { Scenario, SubagentRecord, TeamContext, ToolContext, ToolDiscoveryPool } from "@aibuddy/tool";

import type { NativeDeferral } from "./tool-defer";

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
// RuntimeContext schema — validates input & injects methods
// ============================================================================
//
// The tool-facing contract types it references (ToolContext, TeamContext, Scenario,
// SubagentRecord) live in @aibuddy/tool; this schema produces RuntimeContext, which
// structurally satisfies ToolContext (see the `satisfies` guard below).
//
// Lives in the backend agent module (not common) because it contains behavior (methods).
// Business layer creates via runtimeContextSchema.parse({ taskId, userId, sandbox, writer }).

export const runtimeContextSchema = z
  .object({
    // ════════════════════════════════════════════════════════════════════════
    // ① Identity —— Phase 2 setup-time required;全程不变。
    // ════════════════════════════════════════════════════════════════════════
    taskId: z.string().describe("Task or conversation ID for logging, tracking, and persistence"),
    userId: z.string().describe("Authenticated user ID for permission checks and billing"),

    // ════════════════════════════════════════════════════════════════════════
    // ② Capabilities —— sandbox 是基础设施(全程使用)。注入的工具服务不在此 —— 见 `runAgentLoop` 的
    // `toolServices`(构造期注入,不挂运行时 context)。
    // ════════════════════════════════════════════════════════════════════════
    sandbox: z.custom<ISandbox>().describe("Sandbox instance providing file ops, shell, code execution"),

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
    reminders: z
      .custom<Map<string, string>>()
      .default(() => new Map<string, string>())
      .describe(
        "Keyed system reminders injected into the last user message each step. Keyed (not a flat list) so each " +
          "producer (baseline / plan directive / team member / …) owns its slot and upserts it independently — a " +
          "dynamic reminder replaces its own prior value instead of accumulating or clobbering others.",
      ),
    todos: z
      .custom<TodoItem[]>()
      .optional()
      .describe("Active todo items from the classic write_todos tool; blocks premature completion"),
    plan: z
      .custom<PlanState>()
      .optional()
      .describe("Server-held execution plan from the plan/advance tools; blocks premature completion"),
    subagentRecords: z
      .custom<SubagentRecord[]>()
      .default([])
      .describe("Execution records from completed subagent runs for token tracking and billing"),
    toolDiscovery: z
      .custom<ToolDiscoveryPool>()
      .optional()
      .describe("MCP tool discovery pool — tracks which MCP tools have been discovered via tool_search"),
    nativeDeferral: z
      .custom<NativeDeferral>()
      .optional()
      .describe(
        "Native tool-deferral descriptor (provider strategy + deferred MCP tool names) — set at setup for " +
          "providers with a native tool-search surface (e.g. Anthropic); consumed by buildAgentInputs. " +
          "Mutually exclusive with toolDiscovery (the activeTools fallback).",
      ),

    // ════════════════════════════════════════════════════════════════════════
    // ⑥ Feature surfaces / flags —— 按 tier 或 feature flag 启用。
    // ════════════════════════════════════════════════════════════════════════
    // Agent Team feature surface — present iff team tier is enabled.
    // Coordinator context: { coordinator, execution }
    // Member context: { coordinator, memberId, teamId }
    // After Coordinator invokes spawn_team, `spawnToolCallId` is set so team-execution can
    // route per-member status events back to the spawn_team card on the client.
    team: z
      .custom<TeamContext>()
      .optional()
      .describe(
        "Agent Team feature — coordinator, execution callback, member identity. Absent unless team tier is enabled.",
      ),

    // Scenario — what a run IS, set by its entry/spawn path. Carries the app-composed
    // tool loadout (`scenario.toolKeys`) and the entity bindings tools default to, so the
    // model needn't thread ids through prose. In-memory (rides the run/job invocation,
    // NOT persisted like task.model_slug); absent (= task base) for normal runs.
    scenario: z
      .custom<Scenario>()
      .optional()
      .describe(
        "The run's scenario (e.g. the workbench company a background enrich run targets). Tools read its bindings as a default so ids need not be threaded through the model. Set by the spawn path; undefined (= general task) for ordinary user runs.",
      ),

    // Usage source — which product surface this run is (task/chat/team/subagent).
    // Set by the entry/spawn path; read by agent-loop's per-step metering to
    // attribute model_usage rows (product lane). In-memory (rides the invocation).
    usageSource: z
      .custom<UsageSource>()
      .optional()
      .describe("Product surface for model-usage metering (task/chat/team/subagent). Set by the entry path."),
  })
  .transform((ctx) => {
    // Mutate ctx directly — avoids spread copy so field writes (e.g. ctx.plan = ...)
    // are visible to closures (setReminder, getRemindersText, etc.)
    return Object.assign(ctx, {
      /** Upsert a reminder under `key`. Re-setting the same key REPLACES its value
       *  (so a per-step directive stays single + current); different keys coexist. */
      setReminder(key: string, reminder: string) {
        ctx.reminders.set(key, reminder);
      },

      /** Remove one producer's reminder (e.g. clear the plan directive once complete). */
      clearReminder(key: string) {
        ctx.reminders.delete(key);
      },

      clearReminders() {
        ctx.reminders.clear();
      },

      getRemindersText(): string {
        // Insertion order → stable ordering (baseline first, later producers after).
        return ctx.reminders.size > 0 ? [...ctx.reminders.values()].map((r) => wrapTaskReminder(r)).join("\n") : "";
      },

      write<T extends DataPartEventType>(event: T, eventData: DataParts[T], transient: boolean = false) {
        if (!ctx.writer) return;
        ctx.writer.write({ type: `data-${event}`, data: eventData, transient });
      },

      /** 瞬时事件,不持久化到 message parts。 */
      writeTransient<T extends DataPartEventType>(event: T, eventData: DataParts[T]) {
        if (!ctx.writer) return;
        ctx.writer.write({ type: `data-${event}`, data: eventData, transient: true });
      },
    });
  });

/**
 * RuntimeContext — inferred from runtimeContextSchema (single source of truth).
 */
export type RuntimeContext = z.infer<typeof runtimeContextSchema>;

/**
 * ToolContext —— 工具在 execute 运行期从 `options.context` 看到的**收窄面**(RuntimeContext 的视图)。
 *
 * ai@7 里工具 execute 的 `options.context` 取自 `toolsContext[toolName]`(见 agent-loop.ts 装配
 * ToolLoopAgent 处 —— `runAgentLoop` 把每个工具名都映射到同一个 `RuntimeContext` 实例),**不是**
 * `runtimeContext`(后者只流到 prepareStep / onStepEnd / onToolExecutionEnd)。
 *
 * 工具不需要、也不该看到完整 `RuntimeContext`:reminders / writer / toolDiscovery 是循环内部件;注入的
 * 服务(memoryService / workbenchService / subagentDefs)由各工具 `createTools(deps)` 的
 * 闭包在**构造期**拿。本类型只暴露工具确实在**运行期**访问的字段。
 *
 * 运行期传的就是同一个 `RuntimeContext` 对象(见下方编译期护栏);故对 `todos` / `subagentRecords` 的
 * 写回会被循环其余部分读到 —— ToolContext 是**视图**,不是拷贝。用 `type`(非 `interface`):ai@7 的
 * `Context` 约束是 `Record<string, unknown>`,对象字面量别名可结构赋值,interface 缺隐式索引签名会被拒。
 */

// 编译期护栏:RuntimeContext 必须结构满足 ToolContext(工具运行期从 options.context 看到的收窄面)。
// 若有人从 schema 删了 ToolContext 依赖的字段(sandbox / todos / writeTransient …),这里立刻编译红。
// 纯类型、零运行期成本。runAgentLoop 装配 toolsContext 时传的就是本 context 对象(见 agent-loop.ts)。
const _assertRuntimeContextSatisfiesToolContext = (c: RuntimeContext): ToolContext => c;
void _assertRuntimeContextSatisfiesToolContext;
