import { create } from "zustand";

/**
 * Kanban UI state — only ephemeral view state, never business data.
 *
 * Boards/cards live in React Query cache (server is SSOT).
 * `activeBoardId` and `editingCardId` are pure UI selection.
 */
interface KanbanUIState {
  activeBoardId: string | null;
  editingCardId: string | null;
}

interface KanbanUIActions {
  setActiveBoardId: (boardId: string | null) => void;
  setEditingCardId: (cardId: string | null) => void;
}

export type KanbanUIStore = KanbanUIState & KanbanUIActions;

export const useKanbanUIStore = create<KanbanUIStore>((set) => ({
  activeBoardId: null,
  editingCardId: null,
  setActiveBoardId: (boardId) => set({ activeBoardId: boardId }),
  setEditingCardId: (cardId) => set({ editingCardId: cardId }),
}));
