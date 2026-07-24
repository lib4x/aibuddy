import { z } from "zod";

import type { DataPartEventType, DataParts } from "@zapvol/common";
import type { PlanState } from "@zapvol/common/tools/plan.tool";
import type { TodoItem } from "@zapvol/common/tools/write-todos.tool";

import type { ISandbox } from "../infra/sandbox";
import type { ToolDiscoveryPool } from "./tool-discovery";
import type { SubagentRecord } from "./types";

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
 * Per-call team identity carried on RuntimeContext.
 *
 * Existence of `ctx.team` ⇔ team feature is enabled for this agent run.
 * Coordinator context: `{}` (no memberId/teamId yet; coordinatorAgentId may be set)
 * Member context: `{ memberId, teamId, memberName }`
 * After Coordinator invokes team_create: `spawnToolCallId` is set so team-execution can
 * route per-member status events back to the same client card.
 *
 * Service instances (coordinator, execution) are NOT here — they're process-wide
 * singletons resolved via `teamServicesRegistry.get()` from the team-registry. Mixing
 * per-call identity with singleton service references was the old design's mistake.
 *
 * Note on workspace: all members of a team share the Coordinator's sandbox and
 * workspace path 1:1 — no per-member subdirectory wrapping. Coordination
 * happens by filename (the Coordinator's task brief should specify the output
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
  /** Member ID — set for member agents, absent for Coordinator */
  memberId?: string;
  /** Team ID — set for member agents, absent for Coordinator */
  teamId?: string;
  /**
   * Member name — set for member agents. Used by prompt injection and as the
   * human-readable identifier in messages / audit. Distinct from memberId
   * which is the DB UUID.
   */
  memberName?: string;
  /**
   * Coordinator agent ID — set for Coordinator context only. Carried into team_create so
   * the team row records which conversation agent is the Coordinator, enabling the
   * team-wake-bridge to address the right agent when waking. Absent for
   * Member context.
   */
  coordinatorAgentId?: string;
  /** team_create toolCallId — set when Coordinator invokes team_create, used by execution to route events */
  spawnToolCallId?: string;
  /**
   * Per-run counter of `team_status` invocations.
   *
   * AI SDK keeps the same `tools` map across every step within one
   * `runAgentLoop` / `streamText` call. Without a runtime cap the model can
   * sit in a `status → step → status → step` loop until `stopWhen` fires —
   * observed in the wild as 30+ identical `team_status` cards in a single
   * Coordinator wake turn. The team_status execute increments this and throws on
   * the second+ call so the LLM is forced to either take an action or end
   * the turn. Reset is implicit: a new run creates a new TeamContext.
   */
  statusCallsThisRun?: number;
  /**
   * Side effects accumulated during a Coordinator turn to run at TURN COMMIT
   * rather than mid-turn, so nothing the Coordinator dispatches starts before it
   * has finished its turn:
   *   - team_create / team_replan: member-stream launch thunks (members must not
   *     start streaming while the Coordinator is still talking);
   *   - team_send_message: the `message_sent` emit that wakes the addressed
   *     member (the @-mentioned member starts only after the Coordinator commits).
   * DB rows (team / task / inbox) are still written immediately during the turn
   * (state + validation stay live); only the launch / wake is deferred. The turn
   * owner (chat-orchestrator) flushes these on any non-aborted turn exit.
   */
  deferredActions?: Array<() => void>;
}

// ============================================================================
// RuntimeContext schemas — validates input & injects methods
// ============================================================================

/**
 * RuntimeContext schemas — the runtime context for agent execution.
 *
 * Lives in the backend agent module (not common) because it contains behavior (methods).
 * Business layer creates via runtimeContextSchema.parse({ taskId, userId, sandbox, writer }).
 *
 * Used by: agent-loop, tools, instructions-builder.
 */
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
 * 服务(memoryService / browserBridge / kanbanService / subagentDefs)由各工具 `createTools(deps)` 的
 * 闭包在**构造期**拿。本类型只暴露工具确实在**运行期**访问的字段。
 *
 * 运行期传的就是同一个 `RuntimeContext` 对象(见下方编译期护栏);故对 `todos` / `subagentRecords` 的
 * 写回会被循环其余部分读到 —— ToolContext 是**视图**,不是拷贝。用 `type`(非 `interface`):ai@7 的
 * `Context` 约束是 `Record<string, unknown>`,对象字面量别名可结构赋值,interface 缺隐式索引签名会被拒。
 */
export type ToolContext = {
  /** Task / conversation id —— task / browser / view_turn / complete 读。 */
  readonly taskId: string;
  /** 归属用户 id —— task 生成子 context 时透传。 */
  readonly userId: string;
  /** Workspace 根路径(sandbox.ensureReady 后解析)。 */
  readonly workspace: string;
  /** 用户时区。 */
  readonly timezone: string;
  /** 沙箱实例 —— filesystem / shell / task / complete 用。 */
  readonly sandbox: ISandbox;
  /** 待办 —— 经典 write_todos 覆写,complete / stop-conditions 读。schema 里 optional(未用时缺省)。 */
  todos?: TodoItem[];
  /** 执行计划 —— plan/advance 维护,complete / stop-conditions 读。schema 里 optional(未规划时缺省)。 */
  plan?: PlanState;
  /** 子 agent 运行记录 —— task push,循环末尾读(数组内容可变)。 */
  readonly subagentRecords: SubagentRecord[];
  /** Team 身份 —— team / complete 分支用;非 team 场景为 undefined。 */
  readonly team?: TeamContext;
  /**
   * Upsert a keyed, per-step reminder (injected into the last user message each step, outside
   * the cache prefix — NOT persisted into the tool result). Use for model-facing guidance/events
   * a tool wants the model to see WITHOUT polluting the persisted output. Prefix the key with
   * `once:` for a one-shot (prepareStep injects it once, then clears it). Re-setting a key replaces
   * its value; different keys coexist. Tools own their own keys (e.g. advance → `once:plan`).
   */
  setReminder(key: string, reminder: string): void;
  /** Remove a keyed reminder this tool set earlier. */
  clearReminder(key: string): void;
  /** 事件推送:`transient` 缺省 false → 持久化到 message parts;true → 瞬时不落库。 */
  write<T extends DataPartEventType>(event: T, data: DataParts[T], transient?: boolean): void;
  /** 瞬时事件推送(shell 流式输出、task 子 agent 进度)—— 等价 `write(event, data, true)`。 */
  writeTransient<T extends DataPartEventType>(event: T, data: DataParts[T]): void;
};

// 编译期护栏:RuntimeContext 必须结构满足 ToolContext(工具运行期从 options.context 看到的收窄面)。
// 若有人从 schema 删了 ToolContext 依赖的字段(sandbox / todos / writeTransient …),这里立刻编译红。
// 纯类型、零运行期成本。runAgentLoop 装配 toolsContext 时传的就是本 context 对象(见 agent-loop.ts)。
const _assertRuntimeContextSatisfiesToolContext = (c: RuntimeContext): ToolContext => c;
void _assertRuntimeContextSatisfiesToolContext;
