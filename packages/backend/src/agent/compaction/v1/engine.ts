/**
 * `turn` 引擎适配 —— 把 `buildTurnInput` / `createStepRunner` 包成统一的 `CompactionEngine` 接口
 * (纯 in-loop;度量 / 预算 / tool 预压钩子均自持,turn 末 summarize job 见 `../finalize.ts`)。
 *
 * 命名:`CompactionEngineKind` 字面量是 **`turn`**(摘要最小单元=turn);目录名 `v1/` 是历史代号,
 * 其摘要**机制**是 rolling summary(`RollingSummary` / `ROLLING_SYSTEM_PROMPT` 等仍叫 rolling ——
 * 那是累计滚动摘要这门技术的名字,与引擎种类不是一回事)。
 */

import { measureBudgetPolicy, type BudgetPolicy } from "../budget";
import type { CompactionEngine, StepCompactor } from "../engine";
import { createStepRunner } from "../step-runner";
import { createOnToolExecutionEnd, createToolCompactor } from "../tool/tool-compactor";
import type { CompactionDeps, CompactionRepos } from "../types";
import { buildTurnInput } from "./build-turn-input";

// The rolling engine reads only its own repos — injected directly, no wrapper type.
export function createEngine(
  deps: CompactionDeps,
  repos: Pick<CompactionRepos, "compactionRepo" | "toolCompactionRepo">,
): CompactionEngine {
  const { compactionRepo, toolCompactionRepo } = repos;
  // 引擎自建 ToolCompactor —— onToolExecutionEnd(eager 写)与 step runner(读回)共享同一实例 → 暖 cache 共享;
  // durable store(toolCompactionRepo)仍是 SoT,resume 时经 findCompactedPart 重新暖起。
  const toolCompactor = createToolCompactor(deps, toolCompactionRepo);
  // 消息空间预算 —— v1 的 gating 与对外遥测同一份。buildTurnInput 起手实测 overhead 后设定。
  let budgetPolicy: BudgetPolicy | undefined;
  const requireBudget = (): BudgetPolicy => {
    if (!budgetPolicy) throw new Error("buildTurnInput must run before budget-dependent calls");
    return budgetPolicy;
  };
  return {
    buildTurnInput: async ({ messages, instructions, tools }) => {
      budgetPolicy = await measureBudgetPolicy(deps, { instructions, tools });
      return buildTurnInput(messages, deps, compactionRepo, budgetPolicy);
    },
    get budgetPolicy(): BudgetPolicy {
      return requireBudget();
    },
    createStepCompactor: (): StepCompactor => {
      // runner 每步经 toolCompactor 的 findCompactedPart 从 durable store 读回预压结果(state 持久 → 无 in-flight 快照)。
      const runner = createStepRunner(deps, toolCompactor, requireBudget());
      return {
        apply: (messages) => runner.apply(messages),
      };
    },
    onToolExecutionEnd: (abortSignal) => createOnToolExecutionEnd(deps, toolCompactor, abortSignal),
  };
}
