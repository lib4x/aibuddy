import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import { DEFAULT_APPROVAL_MODE, DEFAULT_PLANNING_MODE, type PlanningMode, type TaskApprovalMode } from "@zapvol/common";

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
  /** Default model for a brand-new task (= most recently picked anywhere) */
  selectedModelId: string;
  /** Per-task model override; overrides default when present for that taskId */
  selectedModelByTaskId: Record<string, string>;
  inputText: string;
  agentStatuses: Record<string, AgentStatus>;
  enabledMcpServerIds: Set<string>;
  /** Knowledge-base documents attached to the next task (by document id). Like
   *  MCP, a per-send loadout selection — empty means the knowledge subagent
   *  stays inactive for that task. */
  enabledKnowledgeIds: Set<string>;
  /** Default approval mode for a brand-new task (= most recently picked). Bound
   *  to the task at create, then immutable — existing tasks read their locked
   *  mode from the server, not from here. */
  selectedApprovalMode: TaskApprovalMode;
  /** Default planning mode for a brand-new task (= most recently picked). Bound
   *  to the task at create, then immutable — existing tasks read their locked
   *  mode from the server, not from here. */
  selectedPlanningMode: PlanningMode;
}

interface TaskUIActions {
  setCurrentTaskId: (id: string | null) => void;
  setSearchQuery: (query: string) => void;
  /**
   * Update the selected model. When `taskId` is provided, also pin it to that
   * task's per-task slot so reopening the task restores this choice. The
   * default is always updated so the next new task inherits the most recent
   * pick.
   */
  setSelectedModelId: (modelId: string, taskId?: string | null) => void;
  setInputText: (text: string) => void;
  resetInput: () => void;
  setTaskAgentStatus: (taskId: string, status: AgentStatus | null) => void;
  toggleMcpServer: (serverId: string) => void;
  setMcpServerEnabled: (serverId: string, enabled: boolean) => void;
  syncMcpServers: (authorizedServerIds: string[]) => void;
  toggleKnowledge: (documentId: string) => void;
  setSelectedApprovalMode: (mode: TaskApprovalMode) => void;
  setSelectedPlanningMode: (mode: PlanningMode) => void;
}

type TaskUIStore = TaskUIState & TaskUIActions;

// ============================================================================
// localStorage helpers
// ============================================================================

const STORAGE_KEY = "zapvol:selectedModelId";
const PER_TASK_STORAGE_KEY = "zapvol:selectedModelByTaskId";
const MCP_STORAGE_KEY = "zapvol:enabledMcpServerIds";
const APPROVAL_MODE_STORAGE_KEY = "zapvol:selectedApprovalMode";
const PLANNING_MODE_STORAGE_KEY = "zapvol:selectedPlanningMode";

/** Read a persisted enum-valued setting, falling back to `fallback` when unset,
 *  invalid, or off-window (SSR). */
function loadEnumSetting<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const raw = localStorage.getItem(key);
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

const APPROVAL_MODES: readonly TaskApprovalMode[] = ["ask", "auto", "full"];
const PLANNING_MODES: readonly PlanningMode[] = ["classic", "metronome"];

function loadSelectedModelId(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(STORAGE_KEY) ?? "";
}

function loadSelectedModelByTaskId(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PER_TASK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function persistSelectedModelByTaskId(map: Record<string, string>) {
  localStorage.setItem(PER_TASK_STORAGE_KEY, JSON.stringify(map));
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
  selectedModelByTaskId: loadSelectedModelByTaskId(),
  inputText: "",
  agentStatuses: {},
  enabledMcpServerIds: loadMcpServerIds(),
  // Knowledge selection is a per-new-task DRAFT (captured into the task at create,
  // then immutable) — NOT a durable preference. Start empty; never persisted to
  // localStorage; reset when the task context changes (see setCurrentTaskId) so it
  // can't leak from one task into the next / into a new task.
  enabledKnowledgeIds: new Set(),
  selectedApprovalMode: loadEnumSetting(APPROVAL_MODE_STORAGE_KEY, APPROVAL_MODES, DEFAULT_APPROVAL_MODE),
  selectedPlanningMode: loadEnumSetting(PLANNING_MODE_STORAGE_KEY, PLANNING_MODES, DEFAULT_PLANNING_MODE),

  // Switching the task identity discards any in-flight `inputText` draft —
  // a draft typed for task A doesn't belong on task B (or on the new-task
  // page). Without this, slash tokens like `/code-review` would survive
  // navigation and render as chips in an unrelated context.
  setCurrentTaskId: (id) =>
    set((s) => (s.currentTaskId === id ? s : { currentTaskId: id, inputText: "", enabledKnowledgeIds: new Set() })),
  setSearchQuery: (query) => set({ searchQuery: query }),
  setSelectedModelId: (modelId, taskId) => {
    localStorage.setItem(STORAGE_KEY, modelId);
    set((s) => {
      if (!taskId) return { selectedModelId: modelId };
      const nextMap = { ...s.selectedModelByTaskId, [taskId]: modelId };
      persistSelectedModelByTaskId(nextMap);
      return { selectedModelId: modelId, selectedModelByTaskId: nextMap };
    });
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

  toggleKnowledge: (documentId) =>
    set((s) => {
      const next = new Set(s.enabledKnowledgeIds);
      if (next.has(documentId)) next.delete(documentId);
      else next.add(documentId);
      return { enabledKnowledgeIds: next };
    }),

  setSelectedApprovalMode: (mode) => {
    localStorage.setItem(APPROVAL_MODE_STORAGE_KEY, mode);
    set({ selectedApprovalMode: mode });
  },

  setSelectedPlanningMode: (mode) => {
    localStorage.setItem(PLANNING_MODE_STORAGE_KEY, mode);
    set({ selectedPlanningMode: mode });
  },
}));

// ============================================================================
// Atomic hooks
// ============================================================================

export const useCurrentTaskId = () => useTaskUIStore((s) => s.currentTaskId);
export const useSearchQuery = () => useTaskUIStore((s) => s.searchQuery);
/**
 * Resolve the selected model. With `taskId`, returns the per-task pinned
 * choice if any, otherwise the global default. Without `taskId`, returns
 * just the global default (used by the new-task page before a task exists).
 */
export const useSelectedModelId = (taskId?: string | null) =>
  useTaskUIStore((s) => (taskId && s.selectedModelByTaskId[taskId]) || s.selectedModelId);
export const useInputText = () => useTaskUIStore((s) => s.inputText);

export const useAgentStatus = (taskId: string | null) =>
  useTaskUIStore((s) => (taskId ? (s.agentStatuses[taskId] ?? null) : null));

export const useEnabledMcpServerIds = () => useTaskUIStore((s) => s.enabledMcpServerIds);

export const useEnabledKnowledgeIds = () => useTaskUIStore((s) => s.enabledKnowledgeIds);

export const useSelectedApprovalMode = () => useTaskUIStore((s) => s.selectedApprovalMode);

export const useSelectedPlanningMode = () => useTaskUIStore((s) => s.selectedPlanningMode);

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
      toggleKnowledge: s.toggleKnowledge,
      setSelectedApprovalMode: s.setSelectedApprovalMode,
      setSelectedPlanningMode: s.setSelectedPlanningMode,
    })),
  );
