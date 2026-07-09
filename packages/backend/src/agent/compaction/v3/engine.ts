/**
 * v3(统一 checkpoint)引擎适配器 —— 阈值门控的 CHECKPOINT 模型。完整规格见 ./DESIGN.md。
 *
 * 两个 checkpoint 都走**同一个** `compact` 操作(L6),只在源 + allowLlmFloor 上不同:
 *   - `buildTurnInput`   → PREFLIGHT:源 ui、allowLlmFloor true —— 非热路径,舍得花 LLM 跑 summarize floor。
 *   - `createStepCompactor` → STEP:源 model、allowLlmFloor false —— 热路径,shrink 走廉价 read-through 但不起
 *                             floor LLM;耗尽时升级为 ContextLengthError(合 agent loop 的 error-recovery 契约)。
 *   工具压缩(shrink)两路都恒尝试:读 `onToolExecutionEnd` 急切写入 `task_tool_compaction` 的预处理态,
 *   miss 回落 drop —— 与 v1 共用同一份预处理。
 *   turn 末只写跨 turn 真实锚 —— 已移出本引擎,见 `../finalize.ts` 的 `finalizeTurnCompaction`(`part` 分支)。
 *   v3 没有 turn 末的急切入队、也没有后台 summarize job:压缩在下个 preflight 同步发生。
 *
 * `SnapshotStore` + `CompactorState` 每个引擎实例只建一次,跨 `buildTurnInput` + 本 turn 的每一步共享(turn 内
 * replay + 真实锚 / 防抖连续性)。
 *
 * 接线:v3 可选(显式 `compactionEngine:"part"`),floor summarizer(`summarize` = `createSummarizer`)已接,
 * 持久化的 `SnapshotRepository` 在 composition root(server `task-orchestrator`、desktop `agent-handler`)已接 →
 * 跨 turn replay + 迭代 summary 链得以持久化。隔离路径(subagent / chat / benchmark / 单测)不注入 repo →
 * `createSnapshotStore` 走内存(turn 内正确,每新 turn 从裸重推);下面的 warn 标出这点,免得它悄悄进到长程运行。
 * v3 保持 opt-in(rollout 分配器从不发它)。
 */

import type { ModelMessage } from "ai";

import { getLogger } from "../../../logger";
import type { ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import { ContextLengthError } from "../../errors";
import { computeBudgetPolicy, measureBudgetPolicy, type BudgetPolicy } from "../budget";
import type { CompactionEngine, StepCompactor } from "../engine";
import { createOnToolExecutionEnd, createToolCompactor } from "../tool/tool-compactor";
import type { CompactionDeps } from "../types";
import { compactPreflight, compactStep, type CompactContext } from "./compact";
import { createCompactorState } from "./compactor-state";
import { createSnapshotStore, type SnapshotRepository } from "./snapshot-store";
import { createSummarizer } from "./summarizer";
import { createToolShrinker } from "./tool-shrinker";

const log = getLogger("compaction-v3");

// v3 自算**全 prompt 空间**预算(不扣 overhead)—— 它的锚是实测 totalTokens、已含真实 overhead(见 compactor-state)。
// 故不收 agent-loop 下发的 message 空间 policy;那个 policy 只服务 v1。
export function createEngine(
  deps: CompactionDeps,
  snapshotRepo: SnapshotRepository | undefined,
  toolCompactionRepo: ToolCompactionRepository | undefined,
): CompactionEngine {
  if (!snapshotRepo) {
    log.warn("compaction.v3_no_snapshot_repo", {
      taskId: deps.taskId,
      detail:
        "v3 running in-memory: cross-turn compaction state will NOT persist. Wire a durable SnapshotRepository before production/long-horizon use.",
    });
  }
  const store = createSnapshotStore({ taskId: deps.taskId, repo: snapshotRepo });
  const state = createCompactorState();
  // 工具压缩预处理缓存 —— onToolExecutionEnd(急切写)与 shrink(read-through 读)共享同一实例;durable store
  // (task_tool_compaction)是 SoT,与 v1 共用同一份预处理。
  const toolCompactor = createToolCompactor(deps, toolCompactionRepo);
  const shrink = createToolShrinker(toolCompactor);
  // FLOOR;reduceToBudget 只在 preflight 调它
  const summarize = createSummarizer(deps);
  const budget = computeBudgetPolicy(deps, { instructionsTokens: 0, toolsTokens: 0 });
  // 跨 buildTurnInput + 本 turn 每一步共享(turn 内 replay + 校准连续性)。
  const ctx: CompactContext = { store, state, shrink, summarize, budget };

  // 消息空间遥测预算(实测 overhead)—— buildTurnInput 起手设定,供 prepareStep 预测 + admin 快照读。
  // 与上面的 `budget`(全 prompt 空间 gating 预算)是两件事:后者门控压缩,前者只对外暴露供遥测。
  let telemetryBudget: BudgetPolicy | undefined;

  return {
    // PREFLIGHT —— 不在热路径,可 shrink(mint)出 gist;种入跨 turn 校准。
    // 起手顺带实测 overhead 设定遥测预算:v3 gating 不需要它(它自算全空间),但 loop 的预测 + 快照要。
    buildTurnInput: async ({ messages, instructions, tools }): Promise<ModelMessage[]> => {
      telemetryBudget = await measureBudgetPolicy(deps, { instructions, tools });
      return compactPreflight(messages, ctx);
    },

    get budgetPolicy(): BudgetPolicy {
      if (!telemetryBudget) throw new Error("buildTurnInput must run before reading budgetPolicy");
      return telemetryBudget;
    },

    // STEP —— 热路径;shrink 走廉价 read-through(读预处理),耗尽时 ContextLengthError(error-recovery)。
    createStepCompactor: (): StepCompactor => ({
      apply: async (messages: ModelMessage[]) => {
        try {
          return await compactStep(messages, ctx);
        } catch (error) {
          // ContextLengthError 是"削减用尽"信号,必须上抛给主循环 error-recovery;其余失败(如逐 part reduce
          // 的 snapshot `store.put` 瞬时写失败)降级到 raw —— 与 v1 step-runner 一致,不让一次写失败中断整轮。
          if (error instanceof ContextLengthError) throw error;
          log.error("compaction.step_compact_failed", { taskId: deps.taskId, error });
          return { messages, savedTokens: 0 };
        }
      },
      // 上一步真实 usage 立锚(含实测 output);`increment` = 本步工具结果的 char 估,供**下一步**门控只估这一截。
      observeUsage: (usage, increment): void => state.observeUsage(usage, increment),
    }),

    // per-tool 急切预压:工具完成即在后台把输出压好写 task_tool_compaction(与 v1 同一份),
    // shrink 之后 read-through 读回。藏 LLM 延迟于后台,热路径的 shrink 因此廉价。
    onToolExecutionEnd: (abortSignal) => createOnToolExecutionEnd(deps, toolCompactor, abortSignal),
  };
}
