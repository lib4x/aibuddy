import { useCallback, useEffect, useState } from "react";

import { useBridgeService } from "../context/bridge-context";
import type { AllowlistEntry } from "../session-manager";

export interface UseAllowlistResult {
  entries: AllowlistEntry[] | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  add: (domain: string, ttlMs?: number) => Promise<void>;
  remove: (domain: string) => Promise<void>;
}

export function useAllowlist(): UseAllowlistResult {
  const svc = useBridgeService();
  const [entries, setEntries] = useState<AllowlistEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await svc.listAllowlist();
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

  const add = useCallback(
    async (domain: string, ttlMs?: number) => {
      setBusy(true);
      setError(null);
      try {
        await svc.addToAllowlist(domain, ttlMs);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [svc, refresh],
  );

  const remove = useCallback(
    async (domain: string) => {
      setBusy(true);
      setError(null);
      try {
        await svc.removeFromAllowlist(domain);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [svc, refresh],
  );

  return { entries, loading, busy, error, refresh, add, remove };
}
