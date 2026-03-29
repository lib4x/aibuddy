import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

// ============================================================================
// Types
// ============================================================================

export interface AgentStatus {
  text: string;
  type: "progress" | "code" | "file" | "thinking" | "general";
}

interface TaskUIState {
  currentTaskId: string | null;
  searchQuery: string;
  selectedModelId: string;
  inputText: string;
  agentStatuses: Record<string, AgentStatus>;
  enabledMcpServerIds: Set<string>;
}

interface TaskUIActions {
  setCurrentTaskId: (id: string | null) => void;
  setSearchQuery: (query: string) => void;
  setSelectedModelId: (modelId: string) => void;
  setInputText: (text: string) => void;
  resetInput: () => void;
  setTaskAgentStatus: (taskId: string, status: AgentStatus | null) => void;
  toggleMcpServer: (serverId: string) => void;
  setMcpServerEnabled: (serverId: string, enabled: boolean) => void;
  syncMcpServers: (authorizedServerIds: string[]) => void;
}

type TaskUIStore = TaskUIState & TaskUIActions;

// ============================================================================
// localStorage helpers
// ============================================================================

const STORAGE_KEY = "zapvol:selectedModelId";
const MCP_STORAGE_KEY = "zapvol:enabledMcpServerIds";

function loadSelectedModelId(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(STORAGE_KEY) ?? "";
}

function loadMcpServerIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(MCP_STORAGE_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
  } catch {
    return new Set();
  }
}

function persistMcpServerIds(ids: Set<string>) {
  localStorage.setItem(MCP_STORAGE_KEY, JSON.stringify([...ids]));
}

// ============================================================================
// Store
// ============================================================================

export const useTaskUIStore = create<TaskUIStore>((set) => ({
  currentTaskId: null,
  searchQuery: "",
  selectedModelId: loadSelectedModelId(),
  inputText: "",
  agentStatuses: {},
  enabledMcpServerIds: loadMcpServerIds(),

  setCurrentTaskId: (id) => set({ currentTaskId: id }),
  setSearchQuery: (query) => set({ searchQuery: query }),
  setSelectedModelId: (modelId) => {
    localStorage.setItem(STORAGE_KEY, modelId);
    set({ selectedModelId: modelId });
  },
  setInputText: (text) => set({ inputText: text }),
  resetInput: () => set({ inputText: "" }),
  setTaskAgentStatus: (taskId, status) =>
    set((s) => {
      if (!status) {
        const { [taskId]: _, ...rest } = s.agentStatuses;
        return { agentStatuses: rest };
      }
      return { agentStatuses: { ...s.agentStatuses, [taskId]: status } };
    }),

  toggleMcpServer: (serverId) =>
    set((s) => {
      const next = new Set(s.enabledMcpServerIds);
      if (next.has(serverId)) next.delete(serverId);
      else next.add(serverId);
      persistMcpServerIds(next);
      return { enabledMcpServerIds: next };
    }),

  setMcpServerEnabled: (serverId, enabled) =>
    set((s) => {
      const next = new Set(s.enabledMcpServerIds);
      if (enabled) next.add(serverId);
      else next.delete(serverId);
      persistMcpServerIds(next);
      return { enabledMcpServerIds: next };
    }),

  syncMcpServers: (authorizedServerIds) =>
    set((s) => {
      const validIds = new Set(authorizedServerIds);
      const next = new Set<string>();
      for (const id of s.enabledMcpServerIds) {
        if (validIds.has(id)) next.add(id);
      }
      for (const id of authorizedServerIds) {
        if (!s.enabledMcpServerIds.has(id)) next.add(id);
      }
      persistMcpServerIds(next);
      return { enabledMcpServerIds: next };
    }),
}));

// ============================================================================
// Atomic hooks
// ============================================================================

export const useCurrentTaskId = () => useTaskUIStore((s) => s.currentTaskId);
export const useSearchQuery = () => useTaskUIStore((s) => s.searchQuery);
export const useSelectedModelId = () => useTaskUIStore((s) => s.selectedModelId);
export const useInputText = () => useTaskUIStore((s) => s.inputText);

export const useAgentStatus = (taskId: string | null) =>
  useTaskUIStore((s) => (taskId ? (s.agentStatuses[taskId] ?? null) : null));

export const useEnabledMcpServerIds = () => useTaskUIStore((s) => s.enabledMcpServerIds);

export const useTaskUIActions = () =>
  useTaskUIStore(
    useShallow((s) => ({
      setCurrentTaskId: s.setCurrentTaskId,
      setSearchQuery: s.setSearchQuery,
      setSelectedModelId: s.setSelectedModelId,
      setInputText: s.setInputText,
      resetInput: s.resetInput,
      setTaskAgentStatus: s.setTaskAgentStatus,
      toggleMcpServer: s.toggleMcpServer,
      setMcpServerEnabled: s.setMcpServerEnabled,
      syncMcpServers: s.syncMcpServers,
    })),
  );
