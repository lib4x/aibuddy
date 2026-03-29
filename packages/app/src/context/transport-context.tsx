import { createContext, useContext } from "react";

import type { AgentTransport } from "@/contracts/transport.contract";

const TransportContext = createContext<AgentTransport | null>(null);

export function TransportProvider({ transport, children }: { transport: AgentTransport; children: React.ReactNode }) {
  return <TransportContext.Provider value={transport}>{children}</TransportContext.Provider>;
}

export function useTransport() {
  const ctx = useContext(TransportContext);
  if (!ctx) throw new Error("TransportProvider not found");
  return ctx;
}
