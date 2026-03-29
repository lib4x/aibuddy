import { create } from "zustand";

/**
 * Kanban UI State Store
 *
 * Only manages UI state, not business data.
 * Business data (boards, tasks) is fetched via react-query hooks.
 */
interface KanbanUIState {
  activeBoardId: string | null;
  editingTaskId: string | null;
}

interface KanbanUIActions {
  setActiveBoardId: (boardId: string | null) => void;
  setEditingTaskId: (taskId: string | null) => void;
}

export type KanbanUIStore = KanbanUIState & KanbanUIActions;

export const useKanbanUIStore = create<KanbanUIStore>((set) => ({
  activeBoardId: null,
  editingTaskId: null,
  setActiveBoardId: (boardId) => set({ activeBoardId: boardId }),
  setEditingTaskId: (taskId) => set({ editingTaskId: taskId }),
}));
