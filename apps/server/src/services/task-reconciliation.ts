/**
 * Task reconciler —— 周期性清理 zombie 任务。
 *
 * 多实例环境下,任何一个 server 进程的崩溃 / kill / 滚动升级都会留下"DB 中
 * isActive=true 但实际无 compute 在跑"的僵尸任务。本服务在每个实例后台跑一个
 * 定时器扫描 + 清理。
 *
 * 真相判定:
 *   - **Redis 可用**:zombie ⇔ isActive=true 且 isTaskLocked=false。锁的 heartbeat
 *     由 task-orchestrator 维护,进程死了 90s 内 lock 自然过期。
 *   - **Redis 不可用**(纯本地开发):zombie ⇔ isActive=true 且 updatedAt 早于
 *     `STALE_FALLBACK_MS`。每轮 finalizeTurn / saveUserMessage 都会刷 updatedAt,
 *     一个真正在跑的任务 5 分钟内一定有更新。
 *
 * 操作幂等 —— 多实例并发跑同一次 reconcile,最终态一致。无需分布式锁互斥。
 *
 * 启动时延 60s 跑首次:给同时启动的其它实例时间完成 boot,避免误清正在被它们接管的
 * 任务(它们 boot 后才能拿到 lock)。之后每 2 分钟跑一次。
 */

import type { ActiveTaskSnapshot, TaskRepository } from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";

import { isTaskLocked } from "@/lib/task-lock";
import { wsHub } from "@/lib/ws-hub";

/** Redis 不可用时的兜底:isActive=true 且 updatedAt 早于此阈值 → 视为僵尸。 */
const STALE_FALLBACK_MS = 5 * 60 * 1000; // 5 分钟
/** 启动后首次扫描延迟,让其它实例有机会 boot 完。 */
const STARTUP_DELAY_MS = 60_000;
/** 周期扫描间隔。 */
const SWEEP_INTERVAL_MS = 2 * 60 * 1000;

export interface TaskReconcilerDeps {
  taskRepo: TaskRepository;
  log: Logger;
  hasFreshExecution?: (taskId: string) => Promise<boolean>;
  interruptExecution?: (taskId: string) => Promise<void>;
}

/**
 * Task reconciler —— 周期性扫描 + 清理 zombie 任务。一个 server 实例后台跑一个。
 * runOnce 幂等,可供测试 / 启动 hook / 手动触发。start/stop 管理周期定时器。
 */
export interface TaskReconcilerInstance {
  /** 扫一次。供测试 / 启动 hook / 手动触发使用。 */
  runOnce(): Promise<{ scanned: number; cleaned: number }>;
  /** 启动周期(60s 后跑首次,之后每 2 分钟)。 */
  start(): void;
  /** 停掉周期(graceful shutdown 用)。 */
  stop(): void;
}

export function createTaskReconciler({
  taskRepo,
  log,
  interruptExecution,
  hasFreshExecution,
}: TaskReconcilerDeps): TaskReconcilerInstance {
  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;

  async function isZombie(snap: ActiveTaskSnapshot): Promise<boolean> {
    // 主信号:Redis lock 是否还被持有
    const locked = await isTaskLocked(snap.id);
    if (locked || (await hasFreshExecution?.(snap.id))) return false;

    // Redis 不可用时 isTaskLocked 返回 false,可能误清 → 加 updatedAt 兜底
    // (Redis 可用时这条也无害:lock 都丢了,task 还能被 updatedAt 救回的概率约等于 0)
    const ageMs = Date.now() - snap.updatedAt;
    return ageMs > STALE_FALLBACK_MS;
  }

  async function cleanZombie(snap: ActiveTaskSnapshot): Promise<void> {
    try {
      await taskRepo.update(snap.id, {
        isActive: false,
        awaitingUserInputAt: null,
      });
      await interruptExecution?.(snap.id);
      // 通知该用户所有活跃 tab:列表会刷新,详情页(如果开着)会看到 errored 状态
      wsHub.sendToUser(snap.userId, {
        type: "task:event",
        taskId: snap.id,
        kind: "errored",
        finishReason: "server_restart",
        errorMessage: "Server was restarted while this task was running",
      });
      log.info("reconciler.cleaned_zombie", { taskId: snap.id, userId: snap.userId });
    } catch (error) {
      log.error("reconciler.clean_failed", { taskId: snap.id, error });
    }
  }

  async function runOnce(): Promise<{ scanned: number; cleaned: number }> {
    let scanned = 0;
    let cleaned = 0;
    try {
      const active = await taskRepo.listActive();
      scanned = active.length;
      // 串行扫,避免一次冲击 Redis 太多 EXISTS 调用。规模真大可改成 Promise.all 或分批。
      for (const snap of active) {
        if (await isZombie(snap)) {
          await cleanZombie(snap);
          cleaned++;
        }
      }
    } catch (error) {
      log.error("reconciler.sweep_failed", { error });
    }
    if (cleaned > 0) {
      log.warn("reconciler.sweep_done", { scanned, cleaned });
    } else if (scanned > 0) {
      log.debug("reconciler.sweep_done", { scanned, cleaned });
    }
    return { scanned, cleaned };
  }

  function start(): void {
    if (startupTimer || sweepTimer) return;
    log.info("reconciler.starting", { startupDelayMs: STARTUP_DELAY_MS, sweepIntervalMs: SWEEP_INTERVAL_MS });

    // 启动延迟首扫
    startupTimer = setTimeout(() => {
      startupTimer = null;
      void runOnce();
    }, STARTUP_DELAY_MS);
    if (typeof startupTimer.unref === "function") startupTimer.unref();

    // 周期扫
    sweepTimer = setInterval(() => {
      void runOnce();
    }, SWEEP_INTERVAL_MS);
    if (typeof sweepTimer.unref === "function") sweepTimer.unref();
  }

  function stop(): void {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (sweepTimer) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  }

  return { runOnce, start, stop };
}
