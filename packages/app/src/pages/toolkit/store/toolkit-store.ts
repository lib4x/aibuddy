import { create } from "zustand";

interface ToolkitStoreState {
  /** API Keys tab: selected provider id */
  activeProvider: string | null;
  /** MCP tab: selected server id */
  activeServerId: string | null;
}

interface ToolkitStoreActions {
  setActiveProvider: (provider: string | null) => void;
  setActiveServerId: (serverId: string | null) => void;
}

export const useToolkitStore = create<ToolkitStoreState & ToolkitStoreActions>()((set) => ({
  activeProvider: null,
  activeServerId: null,

  setActiveProvider: (provider) => set({ activeProvider: provider }),
  setActiveServerId: (serverId) => set({ activeServerId: serverId }),
}));
