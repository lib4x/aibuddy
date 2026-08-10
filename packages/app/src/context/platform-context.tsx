import { createContext, useContext } from "react";

import type { Platform } from "@aibuddy/common";

const PlatformContext = createContext<"web" | "desktop">("web");

export function PlatformProvider({ platform, children }: { platform: "web" | "desktop"; children: React.ReactNode }) {
  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>;
}

export const usePlatform = () => useContext(PlatformContext);
