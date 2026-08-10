import type { FieldDef, FieldValue, KanbanBoard, KanbanBoardSummary, KanbanCard } from "@aibuddy/common";

/**
 * Data needed to insert a new board.
 *
 * `fields` and `columnFieldKey` are resolved by the service from the chosen
 * template; the repo just stores them. Repos do not consult the template
 * registry — that's a service concern.
 */
export interface NewBoardData {
  ownerId: string;
  name: string;
  templateKey: string | null;
  fields: FieldDef[];
  columnFieldKey: string;
}

/**
 * Data needed to insert a new card. `values` is the full materialized record
 * (service has already merged with defaults). `position` is the placement
 * within the target column.
 */
export interface NewCardData {
  boardId: string;
  title: string;
  description: string | null;
  values: Record<string, FieldValue>;
  position: number;
}

export interface UpdateCardPatch {
  title?: string;
  description?: string | null;
  /** Pre-validated, fully merged values record. Repo writes as-is. */
  values?: Record<string, FieldValue>;
  position?: number;
}

export interface CardPositionUpdate {
  cardId: string;
  position: number;
}

/**
 * Patch shape for `updateBoard`. Repos write whatever the service hands them
 * — schema validation + orphan-card detection happen at the service layer.
 *
 * `templateKey` is included because the service flips it to `null` whenever
 * `fields` is changed (the board has diverged from its source template).
 */
export interface UpdateBoardPatch {
  name?: string;
  fields?: FieldDef[];
  templateKey?: string | null;
}

export interface KanbanRepository {
  // ── Boards ──
  listBoards(userId: string): Promise<KanbanBoardSummary[]>;
  getBoard(boardId: string): Promise<KanbanBoard | null>;
  createBoard(data: NewBoardData): Promise<KanbanBoard>;
  updateBoard(boardId: string, patch: UpdateBoardPatch): Promise<KanbanBoard>;
  removeBoard(boardId: string): Promise<void>;

  // ── Cards ──
  listCardsByBoard(boardId: string): Promise<KanbanCard[]>;
  getCard(cardId: string): Promise<KanbanCard | null>;
  createCard(data: NewCardData): Promise<KanbanCard>;
  updateCard(cardId: string, patch: UpdateCardPatch): Promise<KanbanCard>;
  removeCard(cardId: string): Promise<void>;

  /**
   * Re-set positions for multiple cards in a single transaction.
   * Used by service when a move/reorder shifts neighbors.
   */
  setCardPositions(updates: CardPositionUpdate[]): Promise<void>;
}
