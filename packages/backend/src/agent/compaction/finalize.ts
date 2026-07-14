/**
 * Turn 末压缩收尾 —— 从压缩引擎里脱出来的独立副作用函数。
 *
 * 它与 in-loop 引擎**不共享任何 live state**:输入全是 config 派生的静态值(`deps`)+ 本轮的仓(`repos`)+ caller 侧事实(`ctx`)。
 * 故不挂在 `CompactionEngine` 接口上 —— 由 caller 在消息**落库后**直接调(失败永不致命,caller 包 `.catch`)。
 *
 * 唯一动作:据末步真实 usage 写跨 turn 真实锚(`meta:anchor`),供下一 turn 的 preflight 种入。
 * 隔离路径(无 snapshotRepo)优雅 no-op;**绝不向消息流写入压缩产物**(铁律 1 —— 无 persist 通道)。
 */

import type { LanguageModelUsage } from "ai";

import { ANCHOR_KEY, createSnapshotStore } from "./snapshot-store";
import type { CompactionDeps, CompactionRepos } from "./types";

/**
 * turn 末所需的原语 —— 由 caller 注入。**没有 `persist`** —— 压缩从结构上不可能写入 task_message
 * (铁律 1 由类型保证,而非纪律)。
 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(锚 / ordering 基准)。 */
  assistantId: string;
  /**
   * 本轮末步的真实 usage(= stepUsages 最后一条)。在此(消息**已落库**后)据它写跨 turn
   * 真实锚 `prevRealTokens = input + output`。放这里而非 in-loop 的 terminal step —— turn 未持久化前的锚无效、
   * 还扰热路径。
   */
  finalUsage?: LanguageModelUsage;
}

export interface FinalizeTurnCompactionParams {
  /** caller 侧的 turn 末事实(assistantId / 末步 usage)—— 本次收尾的主体。 */
  ctx: TurnEndContext;
  /** config 派生的引擎无关核心(taskId / 窗口 / 压缩模型)。 */
  deps: CompactionDeps;
  /** 本轮的 compaction 仓;缺 snapshotRepo(隔离路径)→ 优雅 no-op。 */
  repos?: CompactionRepos;
}

/**
 * turn 末压缩收尾。在消息落库后由 caller 调,失败永不致命(caller 包 `.catch`)。
 * 下一 turn 的 preflight 从写入的 `meta:anchor` 种入。本函数自建 store(从 taskId + repo 重建),
 * 不依赖 in-loop 引擎实例。
 */
export async function finalizeTurnCompaction({ ctx, deps, repos = {} }: FinalizeTurnCompactionParams): Promise<void> {
  const u = ctx.finalUsage;
  if (u?.inputTokens == null) return;
  const store = createSnapshotStore({ taskId: deps.taskId, repo: repos.snapshotRepo });
  await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: u.inputTokens + (u.outputTokens ?? 0) });
}
