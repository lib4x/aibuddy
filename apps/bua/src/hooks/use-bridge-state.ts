import { useEffect, useState } from "react";

import { useBridgeService } from "../context/bridge-context";
import type { BridgeState } from "../contracts/bridge-service";

export function useBridgeState(): BridgeState | null {
  const svc = useBridgeService();
  const [state, setState] = useState<BridgeState | null>(null);

  useEffect(() => {
    let active = true;
    void svc.getState().then((s) => {
      if (active) setState(s);
    });
    const unsub = svc.subscribeState((s) => {
      if (active) setState(s);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [svc]);

  return state;
}
