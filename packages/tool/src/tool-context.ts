/**
 * ToolContext — the **narrowed runtime surface** a tool's `execute` receives.
 *
 * This is a pure CONTRACT, owned by the tool layer. The engine's `RuntimeContext`
 * (core/agent/context.ts, a zod-inferred object with methods) structurally satisfies
 * it — there's a compile-time `satisfies` guard next to RuntimeContext. Keeping the
 * contract here (not the full RuntimeContext) is what lets tools live in leaf packages:
 * a tool only ever needs to see ToolContext, never the engine's construction machinery.
 */

import type { DataPartEventType, DataParts, PlanningMode } from "@aibuddy/common";
import type { PlanState } from "@aibuddy/common/tools/plan.tool";
import type { TodoItem } from "@aibuddy/common/tools/write-todos.tool";
import type { ISandbox } from "@aibuddy/sandbox";

import type { SubagentRecord } from "./subagent-types";

/**
 * Per-call team identity carried on RuntimeContext. Existence of `ctx.team` ⇔ team
 * feature enabled. Coordinator context: `{}`; Member context: `{ memberId, teamId, memberName }`.
 * Service instances (coordinator/execution) are NOT here — resolved via teamServicesRegistry.
 */
export interface TeamContext {
  /** Member ID — set for member agents, absent for Coordinator */
  memberId?: string;
  /** Team ID — set for member agents, absent for Coordinator */
  teamId?: string;
  /** Member name — human-readable identifier in messages / audit (distinct from memberId UUID). */
  memberName?: string;
  /** Coordinator agent ID — set for Coordinator context only; carried into team_create. */
  coordinatorAgentId?: string;
  /** team_create toolCallId — set when Coordinator invokes team_create, routes per-member events. */
  spawnToolCallId?: string;
  /** Per-run counter of `team_status` invocations — throws on 2nd+ call to break status→step loops. */
  statusCallsThisRun?: number;
  /** Member yielded after requesting a reply; its logical task stays open. */
  waitingForReply?: boolean;
  /** Side effects accumulated during a Coordinator turn, flushed at TURN COMMIT (member launch / wake). */
  deferredActions?: Array<() => void>;
}

/**
 * Scenario — what a run IS, set by its entry/spawn path (not the model). OPEN by
 * design; the app composes it and the engine just consumes it:
 *  - `kind` — a free string the app defines (used for telemetry / DB-shadow checks).
 *  - `toolKeys` — the run's loadout, composed app-side per scenario; absent ⇒ the
 *    engine's `baseTaskLoadout()` (the broad interactive default).
 *  - `bindings` — an OPAQUE entity map tools read as DEFAULTS (e.g. workbench tools
 *    fall back to `bindings.companyId`).
 *
 * Core enumerates no product scenario — adding one is purely an app concern (a new
 * `kind` + its `toolKeys` + the ids it scopes), with no engine/leaf type edit. Type-safe
 * construction lives at the spawn site (the app's scenario registry owns the named
 * constructors); the engine only ever sees this shape.
 */
export interface Scenario {
  kind: string;
  /** The run's tool loadout. Undefined ⇒ engine base (`baseTaskLoadout`). */
  toolKeys?: readonly string[];
  /**
   * Scenario-specific system-prompt directive (the run's PROCEDURE), composed app-side
   * and injected task-stably after the tool section. The first-class home for a scoped
   * pass's workflow — an alternative to burying it in a tool's `instructions()`.
   */
  instructions?: string;
  /**
   * Skills this run activates up-front — routed through the SAME validate +
   * activation-reminder path as a user's `/skill-name` (no eager content load; the model loads each
   * via `view_skill` on demand). Formalizes "this scenario uses skill X" as data instead
   * of ad-hoc "use the X skill" prose in the kickoff message.
   */
  skills?: readonly string[];
  /**
   * Model this scenario's runs bind at CREATE — a SYSTEM/product choice, tier-independent (a coach
   * picks its own model regardless of the user's tier). Undefined ⇒ inherit the runtime default.
   * Server-created scenario tasks stamp this on the task row (like a normal task's client-sent model).
   */
  model?: { slug: string; provider?: string };
  /** Planning mode this scenario's runs bind at create. Undefined ⇒ `DEFAULT_PLANNING_MODE`. */
  planningMode?: PlanningMode;
  bindings: Record<string, string>;
}

/**
 * The PERSISTABLE subset of a Scenario — its identity (`kind`) + entity `bindings`.
 *
 * A Scenario's `toolKeys` / `instructions` / `skills` are CODE (rebuilt from `kind` by the
 * app's scenario registry), so only `{ kind, bindings }` is stored — on the task row — so any
 * turn or entry point can rehydrate the full Scenario. This is what makes a run's scenario
 * DURABLE instead of in-memory-only (the fix for a coach task falling back to the base loadout
 * when a turn arrives through a non-scenario route, reload, resume, or the worker).
 */
export type ScenarioDescriptor = Pick<Scenario, "kind" | "bindings">;

export type ToolContext = {
  /** Task / conversation id —— task / complete 读。 */
  readonly taskId: string;
  /** 归属用户 id —— task 生成子 context 时透传。 */
  readonly userId: string;
  /** Workspace 根路径（sandbox.ensureReady 后解析）。 */
  readonly workspace: string;
  /** 用户时区。 */
  readonly timezone: string;
  /** 沙箱实例 —— filesystem / shell / task / complete 用。 */
  readonly sandbox: ISandbox;
  /** 待办 —— write_todos 覆写，complete / stop-conditions 读。 */
  todos?: TodoItem[];
  /** 执行计划 —— plan/advance 维护，complete / stop-conditions 读。 */
  plan?: PlanState;
  /** 子 agent 运行记录 —— task push，循环末尾读。 */
  readonly subagentRecords: SubagentRecord[];
  /** Team 身份 —— team / complete 分支用；非 team 场景为 undefined。 */
  readonly team?: TeamContext;
  /** 场景绑定 —— entry/spawn 路径设（决定 loadout + 工具默认值）；普通 run 为 undefined（= task）。 */
  readonly scenario?: Scenario;
  /**
   * Upsert a keyed, per-step reminder (injected into the last user message each step, outside
   * the cache prefix — NOT persisted into the tool result). Prefix the key with `once:` for a
   * one-shot. Re-setting a key replaces its value; different keys coexist.
   */
  setReminder(key: string, reminder: string): void;
  /** Remove a keyed reminder this tool set earlier. */
  clearReminder(key: string): void;
  /** 事件推送：`transient` 缺省 false → 持久化到 message parts；true → 瞬时不落库。 */
  write<T extends DataPartEventType>(event: T, data: DataParts[T], transient?: boolean): void;
  /** 瞬时事件推送 —— 等价 `write(event, data, true)`。 */
  writeTransient<T extends DataPartEventType>(event: T, data: DataParts[T]): void;
};
