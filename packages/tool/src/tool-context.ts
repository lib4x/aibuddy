/**
 * ToolContext — the **narrowed runtime surface** a tool's `execute` receives.
 *
 * This is a pure CONTRACT, owned by the tool layer. The engine's `RuntimeContext`
 * (core/agent/context.ts, a zod-inferred object with methods) structurally satisfies
 * it — there's a compile-time `satisfies` guard next to RuntimeContext. Keeping the
 * contract here (not the full RuntimeContext) is what lets tools live in leaf packages:
 * a tool only ever needs to see ToolContext, never the engine's construction machinery.
 */

import type { DataPartEventType, DataParts } from "@aibuddy/common";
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
  /** Side effects accumulated during a Coordinator turn, flushed at TURN COMMIT (member launch / wake). */
  deferredActions?: Array<() => void>;
}

/**
 * Scenario — what a run IS, set by its entry/spawn path (not the model). A run's
 * tool loadout is derived from `kind` (see core `resolveLoadout`), and its entity
 * bindings are read by tools as DEFAULTS (e.g. workbench tools fall back to the
 * scoped `companyId`). A discriminated union so each kind carries exactly the
 * bindings it needs — a `match` scenario can't be built without both ids.
 *
 * Absent scenario ⇒ the general `task` loadout (the broad interactive default).
 */
export type Scenario =
  | { kind: "task" }
  | { kind: "match"; candidateId: string; jobId: string }
  | { kind: "enrich"; companyId: string }
  | { kind: "deep_enrich"; companyId: string };

export type ScenarioKind = Scenario["kind"];

/**
 * Flatten a scenario's entity bindings for tools that read a scoped id as a
 * default. Keeps tool code free of per-kind narrowing — one place owns the map.
 */
export function scenarioBindings(scenario?: Scenario): {
  companyId?: string;
  candidateId?: string;
  jobId?: string;
} {
  if (!scenario) return {};
  switch (scenario.kind) {
    case "match":
      return { candidateId: scenario.candidateId, jobId: scenario.jobId };
    case "enrich":
    case "deep_enrich":
      return { companyId: scenario.companyId };
    default:
      return {};
  }
}

/** Named constructors — the type-safe spawn-site entry (both ids required for a match). */
export const matchScenario = (candidateId: string, jobId: string): Scenario => ({ kind: "match", candidateId, jobId });
export const enrichScenario = (companyId: string): Scenario => ({ kind: "enrich", companyId });
export const deepEnrichScenario = (companyId: string): Scenario => ({ kind: "deep_enrich", companyId });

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
