import { create } from "zustand";

interface ToolkitStoreState {
  /** API Keys page: selected provider id (master → detail selection) */
  activeProvider: string | null;
  /** MCP page: selected server id (master → detail selection) */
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
