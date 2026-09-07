/**
 * Team Member Reaper —— 周期性清理"心跳 stale"的 team member stream。
 *
 * 跟 task-reconciler 同性质:多实例 / 滚动升级 / 进程 kill 会留下 stream_run_id
 * 不为空但 heartbeat 早已过期的 zombie member 行。这个服务每隔 SWEEP_INTERVAL_MS
 * 扫一次,把超过 STALE_THRESHOLD_MS 没心跳的行 CAS 清掉,然后通过 coordinator
 * 把它们标 failed,让 Lead 收到 task_failed event 自己 replan。
 *
 * 多实例幂等:`coordinator.listStaleStreams` 返回的每行带 runId,reaper 通过
 * `releaseMemberStream(memberId, runId)` 做 CAS 占领 —— 即使两个 reaper 实例同时
 * 扫到同一行,只有一个的 CAS 会改到行(另一个 affected_rows=0,自然 noop)。
 *
 * 跟 task-reconciler 的差异:
 *   - task-reconciler 看 Redis lock + updatedAt,reaper 看 heartbeat_at 列
 *   - task-reconciler 把 isActive 翻 false,reaper 调 coordinator.reconcileMemberExit
 *     让正常路径处理 fail task + emit event
 */

import { teamServicesRegistry, type TeamCoordinator } from "@aibuddy/core";
import type { Logger } from "@aibuddy/logger";

/** 心跳过老于此阈值即视为 zombie。覆盖 ~4 个心跳周期(每 step 心跳 ~30s)。 */
const STALE_THRESHOLD_MS = 120_000;
/** 启动后首次扫描延迟。让 recoverActiveMemberStreams 先跑完,避免和 recover 抢同一行。 */
const STARTUP_DELAY_MS = 30_000;
/** 周期扫描间隔。 */
const SWEEP_INTERVAL_MS = 90_000;

export interface TeamMemberReaperDeps {
  log: Logger;
}

export interface TeamMemberReaper {
  /** 扫一次。供测试 / 启动 hook / 手动触发使用。 */
  runOnce(): Promise<{ scanned: number; reaped: number }>;
  /** 启动周期(STARTUP_DELAY_MS 后跑首次,之后每 SWEEP_INTERVAL_MS)。 */
  start(): void;
  /** 停掉周期(graceful shutdown 用)。 */
  stop(): void;
}

export function createTeamMemberReaper({ log }: TeamMemberReaperDeps): TeamMemberReaper {
  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;

  async function runOnce(): Promise<{ scanned: number; reaped: number }> {
    let coordinator: TeamCoordinator;
    try {
      ({ coordinator } = teamServicesRegistry.get());
    } catch {
      // team services not initialized — bridge / wiring not done yet. Just skip
      // this tick; the next tick will see services registered.
      return { scanned: 0, reaped: 0 };
    }

    const staleBefore = new Date(Date.now() - STALE_THRESHOLD_MS);
    let stale: Awaited<ReturnType<typeof coordinator.listStaleStreams>>;
    try {
      stale = await coordinator.listStaleStreams(staleBefore);
    } catch (err) {
      log.error(
        "team_member_reaper.scan_failed",
        { error: err instanceof Error ? err.message : String(err) },
        "Stale stream scan threw — will retry next tick",
      );
      return { scanned: 0, reaped: 0 };
    }

    if (stale.length === 0) return { scanned: 0, reaped: 0 };

    let reaped = 0;
    for (const row of stale) {
      try {
        // Atomic stale CAS: a heartbeat renewed after the scan must win and
        // keep ownership. Checking runId alone would reap a recovered stream.
        const owned = await coordinator.reapMemberStream(row.memberId, row.runId, staleBefore);
        if (!owned) continue;
        await coordinator.interruptMemberRun(row.memberId, row.runId, "Member run heartbeat expired");

        // Now run the normal stream-exit reconcile: fail any open task this
        // member held, flip member.status to "failed", emit per-task
        // task_failed events so Lead's wake bridge picks it up.
        await coordinator.reconcileMemberExit(row.teamId, row.memberId, "aborted");
        reaped++;
        log.warn(
          "team_member_reaper.reaped",
          { teamId: row.teamId, memberId: row.memberId, runId: row.runId },
          "Reaped zombie member stream (heartbeat stale)",
        );
      } catch (err) {
        log.error(
          "team_member_reaper.reap_failed",
          {
            teamId: row.teamId,
            memberId: row.memberId,
            runId: row.runId,
            error: err instanceof Error ? err.message : String(err),
          },
          "Failed to reap zombie member — will retry next tick if row still stale",
        );
      }
    }

    log.info("team_member_reaper.swept", { scanned: stale.length, reaped });
    return { scanned: stale.length, reaped };
  }

  function start(): void {
    if (startupTimer || sweepTimer) return;

    startupTimer = setTimeout(() => {
      startupTimer = null;
      void runOnce().catch((err) => {
        log.error("team_member_reaper.startup_sweep_failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      });

      sweepTimer = setInterval(() => {
        void runOnce().catch((err) => {
          log.error("team_member_reaper.sweep_failed", {
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }, SWEEP_INTERVAL_MS);
      if (typeof sweepTimer.unref === "function") sweepTimer.unref();
    }, STARTUP_DELAY_MS);
    if (typeof startupTimer.unref === "function") startupTimer.unref();

    log.info("team_member_reaper.started", {
      startupDelayMs: STARTUP_DELAY_MS,
      sweepIntervalMs: SWEEP_INTERVAL_MS,
      staleThresholdMs: STALE_THRESHOLD_MS,
    });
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
    log.info("team_member_reaper.stopped");
  }

  return { runOnce, start, stop };
}
