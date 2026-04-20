import { createContext, useContext } from "react";
import type { ReactNode } from "react";

import type { BridgeService } from "../contracts/bridge-service";

const BridgeContext = createContext<BridgeService | null>(null);

export function BridgeProvider({ service, children }: { service: BridgeService; children: ReactNode }) {
  return <BridgeContext.Provider value={service}>{children}</BridgeContext.Provider>;
}

export function useBridgeService(): BridgeService {
  const svc = useContext(BridgeContext);
  if (!svc) throw new Error("useBridgeService must be used inside <BridgeProvider>");
  return svc;
}
