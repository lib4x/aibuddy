export interface ExecutionInterval {
  startedAt: Date;
  heartbeatAt: Date;
  endedAt: Date | null;
}
export const EXECUTION_HEARTBEAT_MS = 15_000;
export const EXECUTION_STALE_MS = 60_000;

/** Merge intervals defensively so parallel work never inflates wall-clock execution time. */
export function computeExecutionTime(
  intervals: ExecutionInterval[],
  now: number,
  taskRunning: boolean,
): { durationMs: number | null; isExecuting: boolean } {
  if (intervals.length === 0) return { durationMs: null, isExecuting: false };
  let isExecuting = false;
  const ranges = intervals
    .map((interval) => {
      const fresh = !interval.endedAt && taskRunning && now - interval.heartbeatAt.getTime() < EXECUTION_STALE_MS;
      isExecuting ||= fresh;
      const end = interval.endedAt?.getTime() ?? (fresh ? now : interval.heartbeatAt.getTime());
      return [interval.startedAt.getTime(), Math.min(now, end)] as const;
    })
    .sort((a, b) => a[0] - b[0]);
  let durationMs = 0;
  let until = 0;
  for (const [start, end] of ranges) {
    durationMs += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return { durationMs, isExecuting };
}
