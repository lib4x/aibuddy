/** 编排一个 turn 内的恢复、逐步压缩和工具预压。 */

import type { LanguageModelUsage, ModelMessage, ToolExecutionEndEvent } from "ai";

import type { AppMessage } from "@aibuddy/common";
import { ContextLengthError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import { computeBudgetPolicy, type BudgetPolicy, type OverheadInputs } from "./budget";
import { compactStep, runPreflight, type CompactContext } from "./compact";
import { createCompactionState } from "./compaction-state";
import type { CompactionDeps, CompactionRepos } from "./contracts";
import { createSummaryReducer, createToolReducer } from "./reducers";
import { ANCHOR_KEY, createSnapshotStore } from "./snapshot/snapshot-store";
import { createOnToolExecutionEnd, createToolCompactor } from "./tool-compactor";

const log = getLogger("compaction-engine");

/** 工具完成后的预压 hook。 */
export type OnToolExecutionEnd = (event: ToolExecutionEndEvent) => Promise<void>;

/** 单个模型 step 的压缩结果。 */
export interface StepCompactionResult {
  messages: ModelMessage[];
  /** 本步新执行 reduce 所节省的 token；仅 replay 或未触发时为 0。 */
  savedTokens: number;
  /** reduce 后的预测输入尺寸；未执行 reduce 时为 `null`。 */
  compactedTokens: number | null;
}

export interface StepCompactor {
  /** 压缩本步 messages；真正进入 reduce 时调用 `onCompactStart`，供上层发送进度。 */
  apply(messages: ModelMessage[], stepIndex: number, onCompactStart: () => void): Promise<StepCompactionResult>;
  /** 用本步真实 usage 和新增工具结果校准下一步预测。 */
  observeUsage(usage: LanguageModelUsage, increment: number): void;
  /** 实测锚加新增内容估算；无锚时调用方回落到全量估算。 */
  readonly predictedTokens: number | null;
}

/** Turn-scoped 压缩引擎；turn 末 anchor 由独立的 `saveTurnAnchor` 保存。 */
export interface CompactionEngine {
  /** turn 起手:把存储历史渲染成本轮喂给模型的 modelMessages(顺带种入跨 turn 锚)。 */
  buildTurnInput(messages: AppMessage[]): Promise<ModelMessage[]>;
  /** 构造时计算、整轮复用的预算。 */
  readonly budgetPolicy: BudgetPolicy;
  /** 创建本轮的 step 压缩器。 */
  createStepCompactor(): StepCompactor;
  /** per-tool 预压钩子(引擎自持;写 durable `task_tool_compaction`,reduce read-through 读回)。 */
  onToolExecutionEnd(abortSignal?: AbortSignal): OnToolExecutionEnd;
}

/**
 * 构造 turn-scoped 引擎。无 repository 时退化为内存状态；预算按已含 overhead 的真实 usage 口径计算，
 * 避免重复扣除 instructions 和 tools。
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
  const toolCompactor = createToolCompactor(deps, toolCompactionRepo);
  const partReducer = createToolReducer(toolCompactor);
  const summaryReducer = createSummaryReducer(deps);

  const budget = await computeBudgetPolicy(deps, prompt, true);
  const ctx: CompactContext = {
    store,
    state,
    partReducer,
    summaryReducer,
    budget,
    assistantId,
    normalizers: deps.toolHooks.getNormalizers(),
  };

  return {
    buildTurnInput: (messages): Promise<ModelMessage[]> => runPreflight(messages, ctx),

    budgetPolicy: budget,

    createStepCompactor: (): StepCompactor => {
      return {
        apply: async (messages: ModelMessage[], stepIndex: number, onCompactStart: () => void) => {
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
        observeUsage: (usage, increment): void => state.observeUsage(usage, increment),
        get predictedTokens(): number {
          return state.predictedTokens;
        },
      };
    },

    onToolExecutionEnd: (abortSignal) => createOnToolExecutionEnd(deps, toolCompactor, abortSignal),
  };
}

// Turn 末只保存 usage anchor；调用方必须先持久化原始 assistant message。

/** Turn 末事实；无消息写入能力，避免压缩产物进入 `task_message`。 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(锚 / ordering 基准)。 */
  assistantId: string;
  /** 本轮末步的真实 usage，用于下一 turn 的 token 锚。 */
  finalUsage?: LanguageModelUsage;
}

export interface SaveTurnAnchorParams {
  /** Assistant id 与末步 usage。 */
  ctx: TurnEndContext;
  /** 引擎依赖。 */
  deps: CompactionDeps;
  /** 缺少 snapshot repository 时退化为内存写入。 */
  repos?: CompactionRepos;
}

/** 在原始消息落库后保存跨 turn usage anchor；不依赖本轮引擎实例。 */
export async function saveTurnAnchor({ ctx, deps, repos = {} }: SaveTurnAnchorParams): Promise<void> {
  const u = ctx.finalUsage;
  if (u?.inputTokens == null) return;
  const store = createSnapshotStore({ taskId: deps.taskId, repo: repos.snapshotRepo });
  await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: u.inputTokens + (u.outputTokens ?? 0) });
}
