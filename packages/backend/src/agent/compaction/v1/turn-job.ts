/**
 * turn 结束时的 rolling summarization job —— 把上一个完成的 turn summarize 进 rolling summary
 * 并持久化的驱动。环境无关的 worker 主体。
 *
 * 服务端的 BullMQ worker(`apps/server/src/jobs/compaction-summarize-worker.ts`)与桌面端的
 * 内联队列闭包(`apps/desktop/src/main/handlers/agent-handler.ts`)各自带着它们的 `CompactionDeps`
 * 调用 `runCompactionJob`。服务端拿到 PG repos + BullMQ 重试;桌面端拿到 SQLite repos + 尽力而为的
 * 内联执行。
 *
 * 流水线:
 * 1. 获取 job row(UNIQUE = 幂等锁)
 * 2. eager summarize-self —— 把刚完成的 turn(`assistantId` = R_n)summarize 进它自己的
 *    generation,anchor=R_n。近因保护在读路径(`buildTurnInput` 通过 `pickReadAnchor` 把近轮保持
 *    raw),不在这里。
 * 3. 顺序检查 —— 要增量 summarize R_n,需要覆盖其前驱的 summary:要求 job(prev) 为 `ready`。
 *    首轮(prev=null)无依赖。
 * 4. 重建 R_n 本身 + 载入 prior rolling summary(覆盖 prev)
 * 5. `summarizeTurn`(增量叙事 summarization)
 * 6. 通过 `compactionRepo.commitSummary` 原子提交,anchor 在 R_n
 *
 * 为什么用 eager(而非旧的把 R_{n-1} 延迟一轮 summarize):每个 turn 在自己的 onFinish 处写入,
 * 让每次 summarize 有整整一个下一 turn 的墙钟时间落地,再被当作实时 read anchor 使用(R_n 只有在
 * 滑出读路径的近因窗口后 —— 约一轮之后 —— 才成为 anchor)。异步 summarization 延迟与近因都由读路径
 * 吸收 —— 见 `build-turn-input.ts` / `pickReadAnchor`。
 *
 * 关于顺序推迟:抛出 `DeferredSummarizeError`。有重试语义的调用方(BullMQ)会恢复;没有的
 * (inline)记录日志并丢弃。
 *
 * turn 重建(`pickTurnUserAndAssistant`)与 segmented 驱动共用,因此放在引擎无关的 `../turn`
 * (reconstruct → summarize)。
 */

import { getLogger } from "../../../logger";
import type { CompactionJobRepository } from "../../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../../repositories/compaction-repository";
import type { ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import type { CompactionDeps } from "../types";
import { pickTurnUserAndAssistant } from "./reconstruct";
import { summarizeTurn } from "./summarize";

const log = getLogger("compaction-turn-job");

// rolling repos 直接注入(不在 deps 上)。toolCompactionRepo 贯穿到 summarize 路径的
// tool-compactor;compactionRepo + compactionJobRepo 在此驱动 job 状态机。
export interface RunCompactionJobParams {
  taskId: string;
  assistantId: string;
  deps: CompactionDeps;
  compactionRepo?: CompactionRepository;
  compactionJobRepo?: CompactionJobRepository;
  toolCompactionRepo?: ToolCompactionRepository;
}

/**
 * 顺序检查推迟本次执行时抛出的哨兵。BullMQ 带 backoff 重试;内联队列记录日志并丢弃
 * (可接受 —— 单进程桌面端的天然顺序性强于 BullMQ 情形)。
 */
export class DeferredSummarizeError extends Error {
  constructor(prevAssistantId: string) {
    super(`summarize deferred — waiting on prev assistantId=${prevAssistantId}`);
    this.name = "DeferredSummarizeError";
  }
}

export async function runCompactionJob(params: RunCompactionJobParams): Promise<void> {
  const { taskId, assistantId, deps, compactionRepo, compactionJobRepo, toolCompactionRepo } = params;

  if (!compactionRepo || !compactionJobRepo) {
    // 调用方接线错误 —— worker 在 deps 缺少 compaction repos 的情况下被调用。
    throw new Error("runCompactionJob requires compactionRepo + compactionJobRepo in CompactionDeps");
  }

  // ─── 1. 获取 job row(幂等锁) ─────────────────────────────
  const row = await compactionJobRepo.upsertJob(taskId, assistantId);
  if (row.status === "ready") {
    log.debug("compaction.summarize_already_ready", { taskId, assistantId });
    return;
  }

  // ─── 2. 顺序检查 —— summarize-self 需要前驱的 summary ─────
  // 我们 summarize 刚完成的 turn(R_n = `assistantId`)本身,anchor=R_n。
  // 要增量 summarize 它,需要覆盖其前驱 R_{n-1} 的 rolling summary —— 由 job(R_{n-1}) 写入。
  // 首轮(prev=null)无依赖。
  //
  // 仅当前驱仍在飞行中(missing / pending / processing)时才推迟。`failed` 的前驱永远不会
  // 变成 `ready`(格式异常的 turn —— 见 pickTurnUserAndAssistant —— 或重试耗尽),因此阻塞在它上面
  // 会让整条下游 summarize 链永久冻结,并让 read window 无界增长。改为继续执行,把 R_n summarize
  // 到最新已提交的 summary 之上(第 4 步通过 findLatestSummary 载入),接受在失败 turn 上留一轮空隙,
  // 而非永久卡死。
  const prev = await compactionRepo.findPrevAssistantId(taskId, assistantId);
  if (prev) {
    const prevJob = await compactionJobRepo.findJobByAssistantId(taskId, prev);
    const prevInFlight = !prevJob || prevJob.status === "pending" || prevJob.status === "processing";
    if (prevInFlight) {
      await compactionJobRepo.markPending(row);
      log.info("compaction.summarize_deferred_prev_not_ready", {
        taskId,
        assistantId,
        prev,
        prevStatus: prevJob?.status ?? "missing",
      });
      throw new DeferredSummarizeError(prev);
    }
    if (prevJob.status === "failed") {
      log.warn("compaction.summarize_prev_failed_proceeding", {
        taskId,
        assistantId,
        prev,
      });
    }
  }

  // ─── 3. 抢占 row(CAS)+ 重建工作状态 ────────────────
  const claimed = await compactionJobRepo.markProcessing(row);
  if (!claimed) {
    // 另一个 worker(或我们此前崩溃、现在被 BullMQ 重试的自身)已持有锁。
    // 退出 —— 那个 worker 会提交,或者若它崩溃,BullMQ 的锁过期会重新入队。
    log.info("compaction.summarize_claim_lost", { taskId, assistantId, observedStatus: row.status });
    return;
  }

  // 重建刚完成的 turn(R_n)—— 我们要 summarize 的那个。
  const turnMessages = await compactionRepo.findTurnMessages(taskId, assistantId);
  if (!turnMessages) {
    const err = new Error(`turn messages not found for assistantId=${assistantId}`);
    await compactionJobRepo.markFailed(row, err);
    log.warn("compaction.summarize_turn_missing", { taskId, assistantId });
    return;
  }

  const turn = pickTurnUserAndAssistant(turnMessages);
  if (!turn) {
    const err = new Error("turn missing user or assistant message");
    await compactionJobRepo.markFailed(row, err);
    log.warn("compaction.summarize_turn_malformed", {
      taskId,
      assistantId,
      messageCount: turnMessages.length,
      roles: turnMessages.map((m) => m.role),
    });
    return;
  }

  // prior summary = 最新已提交的 generation。通常正好是前驱 R_{n-1}(summarize 按 turn 顺序提交)。
  // 若最近有一个或多个 turn summarize 失败(第 2 步越过了 `failed` 前驱),它就是最新一个确实提交了的
  // turn —— 把 R_n summarize 到它之上会跳过失败 turn 的内容,这是保持链条存活的可接受代价。
  // R_1 时为 null(空 summary)。
  const prevSummary = await compactionRepo.findLatestSummary(taskId);

  // ─── 4. 把 turn summarize 进 rolling summary(按约定绝不抛异常) ─
  let result;
  try {
    result = await summarizeTurn({
      deps,
      toolCompactionRepo,
      assistantId,
      prevPayload: prevSummary?.payload ?? null,
      newTurn: turn,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    log.error("compaction.summarize_unexpected_throw", { taskId, assistantId, error });
    throw error;
  }

  // ─── 5. 原子提交 —— 新的 rolling generation,anchor 在被 summarize 的 turn ─
  try {
    await compactionRepo.commitSummary(taskId, {
      jobRow: row,
      summary: {
        assistantId,
        payload: result.payload,
        fallbackTier: result.fallbackTier,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedInputTokens: result.cachedInputTokens,
        modelId: result.modelId,
      },
    });
    log.info("compaction.summarize_completed", {
      taskId,
      assistantId,
      tier: result.fallbackTier,
      summaryChars: result.payload.summary.length,
    });
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await compactionJobRepo.markFailed(row, error);
    log.error("compaction.summarize_commit_failed", { taskId, assistantId, error });
    throw error;
  }
}
