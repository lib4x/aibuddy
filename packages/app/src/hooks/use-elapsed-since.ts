import { useEffect, useState } from "react";

/**
 * 自 `key` 变化时刻起计时,返回累计秒数(精度 0.1s)。
 *
 * 主要用于 agent 思考指示:每个 agentState 阶段对应一个独立 key,
 * 切阶段时计时归零,让用户读到的"X.Xs"始终是当前阶段已耗时。
 */
export function useElapsedSince(key: string | null | undefined): number {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(0);
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 100) / 10);
    }, 100);
    return () => clearInterval(timer);
  }, [key]);

  return elapsed;
}
