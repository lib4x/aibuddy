import type {
  BoardTemplate,
  CreateBoardInput,
  CreateCardInput,
  KanbanBoard,
  KanbanBoardDetail,
  KanbanBoardSummary,
  KanbanCard,
  MoveCardInput,
  UpdateBoardInput,
  UpdateCardInput,
} from "@zapvol/common";

import type { RequestFn } from "../request";

/**
 * HTTP implementation of `KanbanService` — method names MUST mirror the contract.
 */
export function createKanbanModule(request: RequestFn) {
  return {
    listTemplates: () => request<BoardTemplate[]>("/api/kanban/templates"),

    listBoards: () => request<KanbanBoardSummary[]>("/api/kanban/boards"),

    getBoard: (boardId: string) => request<KanbanBoardDetail>(`/api/kanban/boards/${boardId}`),

    createBoard: (input: CreateBoardInput) =>
      request<KanbanBoard>("/api/kanban/boards", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateBoard: (boardId: string, input: UpdateBoardInput) =>
      request<KanbanBoard>(`/api/kanban/boards/${boardId}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    removeBoard: (boardId: string) =>
      request<void>(`/api/kanban/boards/${boardId}`, { method: "DELETE" }),

    createCard: (input: CreateCardInput) =>
      request<KanbanCard>("/api/kanban/cards", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateCard: (cardId: string, input: UpdateCardInput) =>
      request<KanbanCard>(`/api/kanban/cards/${cardId}`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    removeCard: (cardId: string) => request<void>(`/api/kanban/cards/${cardId}`, { method: "DELETE" }),

    moveCard: (cardId: string, input: MoveCardInput) =>
      request<KanbanCard>(`/api/kanban/cards/${cardId}/move`, {
        method: "POST",
        body: JSON.stringify(input),
      }),
  };
}
