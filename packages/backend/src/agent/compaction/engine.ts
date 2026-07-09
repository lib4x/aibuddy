/**
 * 压缩引擎接口 —— agent loop 只认这个接口,纯 **in-loop**:默认 turn(`./v1/engine`,摘要单元=turn);
 * opt-in part unified-checkpoint(`./v3/engine`,摘要单元=part)经 `deps.compactionEngine` 切换。两者都:turn 起手
 * 准备 modelMessages、每 step 管理 working-set,**绝不向消息流写入压缩产物**(铁律 1)。
 *
 * 生命周期点(均 in-loop,不跨 `runAgentLoop` 的 return 边界):
 *   - turn 起手 prefix(`buildTurnInput`)+ 每 step 压缩(`createStepCompactor`)。
 *
 * turn 末收尾**不在此接口上** —— 它与 in-loop 引擎不共享 live state,是按 kind 分派的独立副作用,
 * 见 `./finalize.ts` 的 `finalizeTurnCompaction`(caller 在消息落库后直接调)。
 */

import type { Instructions, LanguageModelUsage, ModelMessage, ToolExecutionEndEvent, ToolSet } from "ai";

import type { AppMessage } from "@zapvol/common";

import type { BudgetPolicy } from "./budget";
import type { CompactionDeps, CompactionRepos } from "./types";
import { createEngine as createTurnEngine } from "./v1/engine";
import { createEngine as createPartEngine } from "./v3/engine";

/** per-tool 预压钩子的类型 —— 引擎经 `onToolExecutionEnd(signal)` 暴露(v1 与 v3 都真写共享的 `task_tool_compaction`)。 */
export type OnToolExecutionEnd = (event: ToolExecutionEndEvent) => Promise<void>;

/** `StepCompactor.apply` 的产物:压缩后消息 + 本步**新触发**的压缩省量(供 loop 落库 / 计数 / 日志)。 */
export interface StepCompactionResult {
  messages: ModelMessage[];
  /**
   * 本步一次**新**压缩(reduce)实际削掉的 token 估算。仅当本步真正跑了 reduce 才 > 0;仅套用既存形态
   * (v3 每步 replay)或未触发时为 0 —— 故可直接当"本步是否触发压缩"的信号,不会把持续的 replay 误计成新事件。
   */
  savedTokens: number;
}

export interface StepCompactor {
  /** prepareStep:压缩本步 messages,返回压缩后的 modelMessages + 本步新压缩省量。 */
  apply(messages: ModelMessage[]): Promise<StepCompactionResult>;
  /**
   * 可选:喂本步真实 `usage`(立锚,含实测 output)+ `increment`(本步工具结果的 char 估,供下一步门控)。让
   * 下一步的压缩决策用"真实锚 + 只估增量"而非全量估(见 v3 `compactor-state`)。onStepEnd 调用;
   */
  observeUsage?(usage: LanguageModelUsage, increment: number): void;
}

/** `buildTurnInput` 的入参:存储历史 + 本轮真正喂给 agent 的 instructions / tools(供内部实测 overhead)。 */
export interface BuildTurnInput {
  messages: AppMessage[];
  instructions: Instructions;
  tools: ToolSet;
}

/**
 * 压缩引擎 —— 自持完整 in-loop 生命周期(turn 末收尾见 `./finalize.ts`,与本引擎无 live state 共享)。
 *
 * 生命周期:`buildTurnInput` **必首调** —— 内部实测 overhead、算预算、渲染 prefix,并设定内部 state;
 * 之后 `budgetPolicy` / `createStepCompactor` / `onToolExecutionEnd` 方可用。
 */
export interface CompactionEngine {
  /** turn 起手(必首调):实测 overhead → 算预算 → 存储历史渲染成本轮喂给模型的 modelMessages。 */
  buildTurnInput(input: BuildTurnInput): Promise<ModelMessage[]>;
  /**
   * 本轮**消息空间**预算(实测 overhead)—— prepareStep 预测 + admin 快照读它。**必须先调 `buildTurnInput`**,
   * 否则读它会抛(该值依赖起手实测的 overhead,不是构造期常量)。语义按引擎不同:**v1** gating 就用这一份;
   * **v3** gating 用它私有的全 prompt 空间预算,这里只暴露消息空间份供**遥测** —— 勿把 `budgetPolicy.trigger`
   * 当 v3 的压缩阈值(那不是它 gate 的值)。
   */
  readonly budgetPolicy: BudgetPolicy;
  /** 创建本轮的 step 压缩器(v1 同样依赖已算好的预算,故 `buildTurnInput` 后才可调)。 */
  createStepCompactor(): StepCompactor;
  /** per-tool 预压钩子(引擎自持;v1 + v3 都真写共享的 `task_tool_compaction`,step-runner / shrink read-through 读回)。`buildTurnInput` 后调用。 */
  onToolExecutionEnd(abortSignal?: AbortSignal): OnToolExecutionEnd;
}

/**
 * 构造压缩引擎。默认 turn;`deps.compactionEngine === "part"` 切到 part unified-checkpoint 引擎(opt-in,rollout 从不自动选它)。
 * `default` 分支兜住 null 与历史 `rolling` 行 → 都落 turn。
 *
 * 引擎种类经 composition root → config → deps 注入,**不读全局 env**(见`CompactionEngineKind` 注释:全局 env 会跨任务串引擎且不可测)。
 *
 * `repos` 是全部 compaction repositories,在此注入(不在 `createCompactionDeps` 里)。dispatcher
 * 只把每个具体引擎会读的 repos 交给它 —— v1 拿 rolling repos、v3 拿 snapshot repo —— 故工厂绝不会
 * 收到它无权触碰的 storage。
 *
 * 预算不再由 caller 下发 —— 每个引擎在 `buildTurnInput` 起手时**自己实测 overhead 并算预算**
 * (`measureBudgetPolicy`),经 `engine.budgetPolicy` 暴露供 prepareStep 预测 + admin 快照读。
 */
export function createCompactionEngine(deps: CompactionDeps, repos: CompactionRepos = {}): CompactionEngine {
  switch (deps.compactionEngine) {
    case "part":
      return createPartEngine(deps, repos.snapshotRepo, repos.toolCompactionRepo);
    default:
      return createTurnEngine(deps, repos);
  }
}
