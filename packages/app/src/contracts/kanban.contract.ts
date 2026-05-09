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

/**
 * Client behavior contract for the typed-fields kanban.
 *
 * Method names MUST match the API module exactly (`api/modules/kanban.ts`).
 * Both web (HTTP) and desktop (IPC) implementations satisfy this interface;
 * UI consumes via `useKanbanService()` — see `service-context.tsx`.
 *
 * `userId` is NOT a parameter — auth is implicit (HTTP cookie / desktop local user).
 */
export interface KanbanService {
  // ── Templates ──
  listTemplates(): Promise<BoardTemplate[]>;

  // ── Boards ──
  listBoards(): Promise<KanbanBoardSummary[]>;
  getBoard(boardId: string): Promise<KanbanBoardDetail>;
  createBoard(input: CreateBoardInput): Promise<KanbanBoard>;
  updateBoard(boardId: string, input: UpdateBoardInput): Promise<KanbanBoard>;
  removeBoard(boardId: string): Promise<void>;

  // ── Cards ──
  createCard(input: CreateCardInput): Promise<KanbanCard>;
  updateCard(cardId: string, input: UpdateCardInput): Promise<KanbanCard>;
  removeCard(cardId: string): Promise<void>;
  moveCard(cardId: string, input: MoveCardInput): Promise<KanbanCard>;
}
