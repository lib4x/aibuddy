import { useCallback, useEffect, useState } from "react";

import { useBridgeService } from "../context/bridge-context";
import type { SessionHistoryEntry } from "../session-history";

export interface UseSessionHistoryResult {
  entries: SessionHistoryEntry[] | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  clear: () => Promise<void>;
}

export function useSessionHistory(): UseSessionHistoryResult {
  const svc = useBridgeService();
  const [entries, setEntries] = useState<SessionHistoryEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await svc.listSessionHistory();
    setEntries(next);
  }, [svc]);

  useEffect(() => {
    let active = true;
    void refresh()
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  const clear = useCallback(async () => {
    setError(null);
    try {
      await svc.clearSessionHistory();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    }
  }, [svc, refresh]);

  return { entries, loading, error, refresh, clear };
}
