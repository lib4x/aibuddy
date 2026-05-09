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
import type { KanbanService } from "@zapvol/app";

export function createKanbanService(): KanbanService {
  return {
    listTemplates: (): Promise<BoardTemplate[]> => window.electron.invoke("kanban:listTemplates"),

    listBoards: (): Promise<KanbanBoardSummary[]> => window.electron.invoke("kanban:listBoards"),

    getBoard: (boardId: string): Promise<KanbanBoardDetail> => window.electron.invoke("kanban:getBoard", boardId),

    createBoard: (input: CreateBoardInput): Promise<KanbanBoard> => window.electron.invoke("kanban:createBoard", input),

    updateBoard: (boardId: string, input: UpdateBoardInput): Promise<KanbanBoard> =>
      window.electron.invoke("kanban:updateBoard", boardId, input),

    removeBoard: (boardId: string): Promise<void> => window.electron.invoke("kanban:removeBoard", boardId),

    createCard: (input: CreateCardInput): Promise<KanbanCard> => window.electron.invoke("kanban:createCard", input),

    updateCard: (cardId: string, input: UpdateCardInput): Promise<KanbanCard> =>
      window.electron.invoke("kanban:updateCard", cardId, input),

    removeCard: (cardId: string): Promise<void> => window.electron.invoke("kanban:removeCard", cardId),

    moveCard: (cardId: string, input: MoveCardInput): Promise<KanbanCard> =>
      window.electron.invoke("kanban:moveCard", cardId, input),
  };
}
