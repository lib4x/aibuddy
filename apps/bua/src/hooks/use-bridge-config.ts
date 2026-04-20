import { useCallback, useEffect, useState } from "react";

import type { BridgeConfig } from "../bridge-config";
import { useBridgeService } from "../context/bridge-context";

export interface UseBridgeConfigResult {
  config: BridgeConfig | null | undefined;
  loading: boolean;
  saving: boolean;
  error: string | null;
  save: (next: BridgeConfig) => Promise<void>;
  clear: () => Promise<void>;
}

export function useBridgeConfig(): UseBridgeConfigResult {
  const svc = useBridgeService();
  const [config, setConfig] = useState<BridgeConfig | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void svc
      .getConfig()
      .then((c) => {
        if (active) setConfig(c);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [svc]);

  const save = useCallback(
    async (next: BridgeConfig) => {
      setSaving(true);
      setError(null);
      try {
        await svc.saveConfig(next);
        setConfig(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [svc],
  );

  const clear = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await svc.clearConfig();
      setConfig(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setSaving(false);
    }
  }, [svc]);

  return { config, loading, saving, error, save, clear };
}
