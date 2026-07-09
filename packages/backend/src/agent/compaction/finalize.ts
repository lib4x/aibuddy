/**
 * Turn 末压缩收尾 —— 从压缩引擎里脱出来的、按 kind 分派的独立副作用函数。
 *
 * 它与 in-loop 引擎**不共享任何 live state**:只按引擎种类(`deps.compactionEngine`)分派到各自的
 * turn 末动作,输入全是 config 派生的静态值(`deps`)+ 本轮的仓(`repos`)+ caller 侧事实(`ctx`)。
 * 故不挂在 `CompactionEngine` 接口上 —— 由 caller 在消息**落库后**直接调(失败永不致命,caller 包 `.catch`)。
 *
 *   - turn(rolling,默认):enqueue 后台 rolling summarization job(写 task_compaction)。
 *   - part(v3,opt-in):据末步真实 usage 写跨 turn 真实锚(meta:anchor)。
 *
 * 两条路径都:隔离路径(无对应 repo)优雅 no-op、**绝不向消息流写入压缩产物**(铁律 1 —— 无 persist 通道)。
 * `kind` 单一来源即 `deps.compactionEngine`(与 `createCompactionEngine` 选 in-loop 引擎同源)——
 * 读 / 写路径解析到同一引擎在结构上有保证,不再靠两处手抄同源。
 */

import type { LanguageModelUsage } from "ai";

import type { JobQueue } from "../../infra/job-queue";
import type { CompactionDeps, CompactionRepos } from "./types";
import { runCompactionJob } from "./v1/turn-job";
import { ANCHOR_KEY, createSnapshotStore } from "./v3/snapshot-store";

/**
 * turn 末所需的编排器原语 —— 由 caller 注入。
 *
 * 只有 `jobQueue`(enqueue rolling summarization job)+ 折叠所需的标识。**没有 `persist`** ——
 * 压缩从结构上不可能写入 task_message(铁律 1 由类型保证,而非纪律)。
 */
export interface TurnEndContext {
  /** 刚结束这轮的 assistant 消息 id(summarize job 的 key + ordering 基准)。 */
  assistantId: string;
  /** 后台任务派发(server BullMQ / desktop inline)。用它 enqueue rolling summarization job。 */
  jobQueue: JobQueue;
  /**
   * 本轮末步的真实 usage(= stepUsages 最后一条)。part(v3)在此(消息**已落库**后)据它写跨 turn
   * 真实锚 `prevRealTokens = input + output`。放这里而非 in-loop 的 terminal step —— turn 未持久化前的锚无效、
   * 还扰热路径。turn(v1)忽略。
   */
  finalUsage?: LanguageModelUsage;
}

export interface FinalizeTurnCompactionParams {
  /** config 派生的引擎无关核心(taskId / 窗口 / 压缩模型 / kind)。 */
  deps: CompactionDeps;
  /** 本轮的 compaction 仓;整体缺省或单项缺项 → 对应路径优雅 no-op(隔离路径不注入任何仓)。 */
  repos?: CompactionRepos;
  /** caller 侧的 turn 末事实(assistantId / jobQueue / 末步 usage)。 */
  ctx: TurnEndContext;
}

/**
 * turn 末压缩收尾。在消息落库后由 caller 调,失败永不致命(caller 包 `.catch`)。
 * `kind` 缺省 / 历史 `rolling` 行 → 落 turn 分支(与 `createCompactionEngine` 的 default 对齐)。
 */
export async function finalizeTurnCompaction({ deps, repos = {}, ctx }: FinalizeTurnCompactionParams): Promise<void> {
  switch (deps.compactionEngine) {
    case "part": {
      // 下一 turn 的 preflight 从它种入。本函数自建 store(从 taskId + repo 重建),不依赖 in-loop 引擎实例。
      const u = ctx.finalUsage;
      if (u?.inputTokens == null) return;
      const store = createSnapshotStore({ taskId: deps.taskId, repo: repos.snapshotRepo });
      await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: u.inputTokens + (u.outputTokens ?? 0) });
      return;
    }
    default: {
      // turn(rolling,默认):enqueue 后台 rolling summarization job。
      //   - BullMQ(server):序列化 payload,worker 进程从 payload 重建依赖跑 processCompactionSummarize;
      //     `execute` 闭包被忽略。
      //   - inline(desktop/dev):忽略 payload,直接跑闭包(闭包持有 live deps)。
      //     ordering 检查的 DeferredSummarizeError 由 inline 队列吞掉(单进程天然有序)。
      // runCompactionJob 需要 compactionRepo + compactionJobRepo 两者(缺任一即抛)。隔离路径(subagent /
      // chat / benchmark)两者皆缺 → 不入队;缺其一也不入队,否则 inline 队列里闭包会抛 job-repo 缺失错。
      const { compactionRepo, compactionJobRepo, toolCompactionRepo } = repos;
      if (!compactionRepo || !compactionJobRepo) return;
      ctx.jobQueue.enqueue(
        "compaction.summarize",
        {
          taskId: deps.taskId,
          ...(deps.userId ? { userId: deps.userId } : {}),
          ...(deps.useUserKey ? { useUserKey: true } : {}),
          assistantId: ctx.assistantId,
          contextWindow: deps.contextWindow,
          compactionModel: deps.compactionModel,
          ...(deps.compactionFallbackModelId ? { compactionFallbackModelId: deps.compactionFallbackModelId } : {}),
          engine: "turn",
        },
        () =>
          runCompactionJob({
            taskId: deps.taskId,
            assistantId: ctx.assistantId,
            deps,
            compactionRepo,
            compactionJobRepo,
            toolCompactionRepo,
          }),
        { jobId: `compaction:${deps.taskId}:${ctx.assistantId}` },
      );
    }
  }
}
