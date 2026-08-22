/**
 * 【编排 orchestration】压缩引擎 —— part-addressed checkpoint 模型,agent loop 只认这里的接口 + 工厂,纯 **in-loop**。
 *
 * `buildTurnInput`→`runPreflight` 恢复有界 checkpoint(replay),不 reduce/floor:在裸全量历史上套回持久 summary + 各 part 削减态,
 * 把进入 step 的 M0 收敛成「summary + 裸窗」—— 长程下不随历史无界增长。turn 起手若仍超预算,
 * 由 step0 增量 reduce(step0 收这份有界 M0,走与 in-loop step 同一条 `compactStep`,在首个模型调用前压它)。
 *   floor(fold)每步都可用:超预算就地折叠,而非抛错重跑;耗尽(连 floor 都塞不下)才升级 ContextLengthError。
 *   工具压缩(reduce)恒尝试:读 `onToolExecutionEnd` 急切写入 `task_tool_compaction` 的预处理态,miss 则 skip(不动它,不兜底 drop —— fold 是唯一地板)。
 *
 * `SnapshotStore` + `CompactionState` 每个引擎实例只建一次,跨 `buildTurnInput` + 本 turn 每一步共享(turn 内 replay + 真实锚 / 防抖连续性)。
 *
 * turn 末收尾(`saveTurnAnchor`,见文件末尾)**不在 `CompactionEngine` 接口上** —— 它与 in-loop 引擎不共享 live
 * state,是消息落库后的独立副作用(写跨 turn 真实锚),由 caller 在消息落库后直接调。同处一文件、但独立成 export,
 * 不挂接口:合一是因二者同属"引擎的生命周期",分接口是因它们不共享运行时状态。**绝不向消息流写入压缩产物**(铁律 1)。
 */

import type { LanguageModelUsage, ModelMessage, ToolExecutionEndEvent } from "ai";

import type { AppMessage } from "@aibuddy/common";

import { getLogger } from "@aibuddy/logger";
import { ContextLengthError } from "@aibuddy/errors";
import { computeBudgetPolicy, type BudgetPolicy, type OverheadInputs } from "./budget";
import { compactStep, runPreflight, type CompactContext } from "./compact";
import { createCompactionState } from "./compaction-state";
import { createFoldReducer, createToolReducer } from "./reducers";
import { ANCHOR_KEY, createSnapshotStore } from "./snapshot/snapshot-store";
import { createOnToolExecutionEnd, createToolCompactor } from "./tool-compactor";
import type { CompactionDeps, CompactionRepos } from "./types";

const log = getLogger("compaction-engine");

/** per-tool 预压钩子的类型 —— 引擎经 `onToolExecutionEnd(signal)` 暴露(写 durable `task_tool_compaction`)。 */
export type OnToolExecutionEnd = (event: ToolExecutionEndEvent) => Promise<void>;

/** `StepCompactor.apply` 的产物:压缩后消息 + 本步**新触发**的压缩省量(供 loop 落库 / 计数 / 日志)。 */
export interface StepCompactionResult {
  messages: ModelMessage[];
  /**
   * 本步一次**新**压缩(reduce)实际削掉的 token 估算。仅当本步真正跑了 reduce 才 > 0;仅套用既存形态
   * (每步 replay)或未触发时为 0 —— 故可直接当"本步是否触发压缩"的信号,不会把持续的 replay 误计成新事件。
   */
  savedTokens: number;
  /**
   * 本步压缩后的**原始估算尺寸**(reduce 落点 = 估的有效输入)。仅当本步真正跑了 reduce 才为数;未触发 → null
   * (也是"本步是否压缩"的信号)。压缩**前**尺寸复用已存的 `predictedTokens`(恒等),故只存这一个 raw 值;
   * `saved`(= predicted − compacted)与有效输入误差(= (compacted − billed) / billed)读时派生 —— 不落库派生值
   * (见 [[feedback_store_raw_derive_on_read]])。
   */
  compactedTokens: number | null;
}

export interface StepCompactor {
  /**
   * prepareStep:压缩本步 messages,返回压缩后的 modelMessages + 本步新压缩省量。`stepIndex` = prepareStep 的
   * `steps.length`(与 `task_step_info.stepIndex` 同源),盖进快照的 StepAddress 供 admin 逐步对齐。
   *
   * `onCompactStart` 在本步**真的进入 reduce**(过了防抖门槛、即将做削减/fold 慢活)时同步触发一次;仅套用既存
   * 形态(replay)或未触发压缩时**不**调用。调用方(agent-loop)据此发 UI"正在压缩"进度 —— 压缩层保持 UI 无关,
   * 只暴露一个"我要开始压了"的窄钩子(`() => void`,不认识 RuntimeContext / writer)。**必填**:压缩是同步阻塞的慢活,
   * 每个 caller 都必须显式决定如何通知进度(无 UI 的路径传 `() => {}`)—— 不给"默默忽略"的余地,免得新 transport 漏掉、
   * operator 看到卡死的 UI。
   */
  apply(messages: ModelMessage[], stepIndex: number, onCompactStart: () => void): Promise<StepCompactionResult>;
  /**
   * 喂本步真实 `usage`(立锚,含实测 output)+ `increment`(本步工具结果的 char 估,供下一步门控)。让下一步的
   * 压缩决策用"真实锚 + 只估增量"而非全量估(见 `compaction-state`)。onStepEnd 调用。
   */
  observeUsage(usage: LanguageModelUsage, increment: number): void;
  /**
   * 本步的"真实空间"输入 token 估 = 实测锚 + 增量(`= prevRealTokens + 新输入/工具结果的 char 估`),与压缩门槛
   * 用的是**同一个数**。agent-loop 用它作 admin `predictedTokens`(消息落库前的预测)。只读属性(getter,实时算)——
   * 与 `observeUsage`(写)配对:读=属性、写=方法。锚由 `buildTurnInput` 从持久 `meta:anchor` 种入,故**每轮首步**
   * 也锚在上一轮真实用量上,恒返回数;隔离路径(无持久 repo、无种入)首步返回 `null` → caller 回落全量 char 估。
   */
  readonly predictedTokens: number | null;
}

/**
 * 压缩引擎 —— 自持完整 in-loop 生命周期(turn 末收尾见文件末尾 `saveTurnAnchor`,与本引擎无 live state 共享)。
 *
 * 生命周期:overhead 实测 + 预算在**构造期**(`createCompactionEngine` 收本轮 prompt)算好,故 `budgetPolicy` /
 * `createStepCompactor` / `onToolExecutionEnd` 构造后即可用。`buildTurnInput` 只做 turn 起手的**存储历史 → prefix**
 * 渲染(顺带从持久 `meta:anchor` 种入跨 turn 校准锚)。
 */
export interface CompactionEngine {
  /** turn 起手:把存储历史渲染成本轮喂给模型的 modelMessages(顺带种入跨 turn 锚)。 */
  buildTurnInput(messages: AppMessage[]): Promise<ModelMessage[]>;
  /**
   * 本轮预算(构造期按窗口口径算 —— `ignoreOverhead`;`overhead` 字段仍存实测数供 admin 快照展示)。prepareStep
   * 预测 + admin 快照读它(触发线 = 真实 gate)。
   */
  readonly budgetPolicy: BudgetPolicy;
  /** 创建本轮的 step 压缩器。 */
  createStepCompactor(): StepCompactor;
  /** per-tool 预压钩子(引擎自持;写 durable `task_tool_compaction`,reduce read-through 读回)。 */
  onToolExecutionEnd(abortSignal?: AbortSignal): OnToolExecutionEnd;
}

/**
 * 构造压缩引擎。`repos` 是全部 compaction repositories,在此注入(不在 `createCompactionDeps` 里);引擎只读
 * 它需要的两个(snapshot + tool-compaction),隔离路径(subagent / chat / benchmark / 单测)不注入 → 内存降级。
 *
 * 预算不由 caller 下发 —— 工厂收本轮 `prompt`(instructions + tools),在**构造期**实测 overhead 并按窗口口径算预算
 * (`computeBudgetPolicy(deps, prompt, true)`);overhead 仍进 `budget.overhead` 供展示。故工厂是 async。
 *
 * `assistantId`(本轮消息 id,必填)盖进快照的 StepAddress,供 admin「运行时上下文」逐步对齐。每个 caller 都有一个
 * 稳定 id:server/desktop 传落库消息 id,subagent 传 toolCallId,team 成员传 spawnToolCallId。隔离路径无 snapshotRepo
 * → 位置戳进内存 store 后丢弃,无害。
 *
 * 预算走**窗口口径**(`ignoreOverhead`)—— 锚是实测 totalTokens、已含真实 overhead(见 compaction-state),
 * 再从 window 扣 overhead 就是双扣。
 */
export async function createCompactionEngine(
  deps: CompactionDeps,
  prompt: OverheadInputs,
  assistantId: string,
  repos: CompactionRepos = {},
): Promise<CompactionEngine> {
  const { snapshotRepo, toolCompactionRepo } = repos;
  if (!snapshotRepo) {
    log.warn("compaction.no_snapshot_repo", {
      taskId: deps.taskId,
      detail:
        "compaction running in-memory: cross-turn state will NOT persist. Wire a durable SnapshotRepository before production/long-horizon use.",
    });
  }
  const store = createSnapshotStore({ taskId: deps.taskId, repo: snapshotRepo });
  const state = createCompactionState();
  // 工具压缩预处理缓存 —— onToolExecutionEnd(急切写)与 reduce(read-through 读)共享同一实例;durable store
  // (task_tool_compaction)是 SoT。
  const toolCompactor = createToolCompactor(deps, toolCompactionRepo);
  const reduce = createToolReducer(toolCompactor);
  // FLOOR;reduceToBudget 只在 preflight/step 调它。
  const fold = createFoldReducer(deps);

  // 构造期实测 overhead + 算预算(窗口口径,`ignoreOverhead: true`)。budget + ctx 整轮复用(turn 内 replay + 校准连续性)。
  const budget = await computeBudgetPolicy(deps, prompt, true);
  // assistantId(turn 不变)进 ctx;每步 stepIndex 由 apply 作参数传给 compactStep,合成 StepAddress 盖到 reduce
  // 快照上,供 admin 按 step 精确对齐。HITL 归一化器从注入的 `deps.toolHooks` 取(依赖接口,不自取全局 registry)。
  const ctx: CompactContext = {
    store,
    state,
    reduce,
    fold,
    budget,
    assistantId,
    normalizers: deps.toolHooks.getNormalizers(),
  };

  return {
    buildTurnInput: (messages): Promise<ModelMessage[]> => runPreflight(messages, ctx),

    budgetPolicy: budget,

    // STEP —— 热路径;**每一步(含 step0)**都压。step0 收 preflight 恢复的**有界 M0**,与 in-loop step 同一条
    // `compactStep` 路径:turn 起手的增量压缩即在此发生、并报成 step0 自己的压缩统计。
    createStepCompactor: (): StepCompactor => {
      return {
        apply: async (messages: ModelMessage[], stepIndex: number, onCompactStart: () => void) => {
          // 本步步序作显式参数传入(与 task_step_info.stepIndex 同源)→ 合成 StepAddress 盖进快照。
          try {
            return await compactStep(messages, ctx, stepIndex, onCompactStart);
          } catch (error) {
            // ContextLengthError 是"削减用尽"信号,必须上抛给主循环 error-recovery;其余失败(如逐 part reduce
            // 的 snapshot `store.put` 瞬时写失败)降级到 raw —— 不让一次写失败中断整轮。
            if (error instanceof ContextLengthError) throw error;
            log.error("compaction.step_compact_failed", { taskId: deps.taskId, error });
            return { messages, savedTokens: 0, compactedTokens: null };
          }
        },
        // 上一步真实 usage 立锚(含实测 output);`increment` = 本步工具结果的 char 估,供**下一步**门控只估这一截。
        observeUsage: (usage, increment): void => state.observeUsage(usage, increment),
        // 本步真实空间输入估(= 实测锚 + 增量),与压缩门槛同源。首步的锚由 runPreflight 从持久 meta:anchor 种入。
        get predictedTokens(): number {
          return state.predictedTokens;
        },
      };
    },

    // per-tool 急切预压:工具完成即在后台把输出压好写 task_tool_compaction,reduce 之后 read-through 读回。
    onToolExecutionEnd: (abortSignal) => createOnToolExecutionEnd(deps, toolCompactor, abortSignal),
  };
}

// ============================================================================
// TURN 末收尾 —— saveTurnAnchor(独立 export,不挂 CompactionEngine 接口)
//
// 与 in-loop 引擎**不共享任何 live state**:输入全是 config 派生的静态值(`deps`)+ 本轮的仓(`repos`)+ caller 侧
// 事实(`ctx`)。故由 caller 在消息**落库后**直接调(失败永不致命,caller 包 `.catch`)。唯一动作:据末步真实 usage
// 写跨 turn 真实锚(`meta:anchor`),供下一 turn 的 preflight 种入。隔离路径(无 snapshotRepo)优雅 no-op;
// **绝不向消息流写入压缩产物**(铁律 1 —— 无 persist 通道,由类型保证)。
// ============================================================================

/** turn 末所需的原语 —— 由 caller 注入。**没有 `persist`**(压缩从结构上不可能写入 task_message)。 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(锚 / ordering 基准)。 */
  assistantId: string;
  /**
   * 本轮末步的真实 usage(= stepUsages 最后一条)。在此(消息**已落库**后)据它写跨 turn 真实锚
   * `prevRealTokens = input + output`。放这里而非 in-loop 的 terminal step —— turn 未持久化前的锚无效、还扰热路径。
   */
  finalUsage?: LanguageModelUsage;
}

export interface SaveTurnAnchorParams {
  /** caller 侧的 turn 末事实(assistantId / 末步 usage)—— 本次收尾的主体。 */
  ctx: TurnEndContext;
  /** config 派生的引擎无关核心(taskId / 窗口 / 压缩模型)。 */
  deps: CompactionDeps;
  /** 本轮的 compaction 仓;缺 snapshotRepo(隔离路径)→ 优雅 no-op。 */
  repos?: CompactionRepos;
}

/**
 * 写跨 turn 真实锚。在消息落库后由 caller 调,失败永不致命(caller 包 `.catch`)。下一 turn 的 preflight 从写入的
 * `meta:anchor` 种入。本函数自建 store(从 taskId + repo 重建),不依赖 in-loop 引擎实例。
 */
export async function saveTurnAnchor({ ctx, deps, repos = {} }: SaveTurnAnchorParams): Promise<void> {
  const u = ctx.finalUsage;
  if (u?.inputTokens == null) return;
  const store = createSnapshotStore({ taskId: deps.taskId, repo: repos.snapshotRepo });
  await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: u.inputTokens + (u.outputTokens ?? 0) });
}
