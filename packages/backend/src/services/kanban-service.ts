import {
  getBoardTemplate,
  validateCardValues,
  withDefaultValues,
  type CreateBoardInput,
  type CreateCardInput,
  type FieldValue,
  type KanbanBoard,
  type KanbanBoardDetail,
  type KanbanBoardSummary,
  type KanbanCard,
  type MoveCardInput,
  type UpdateBoardInput,
  type UpdateCardInput,
} from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { CardPositionUpdate, KanbanRepository } from "../repositories/kanban-repository";

/**
 * Orchestrates kanban CRUD on top of a `KanbanRepository`.
 *
 * Responsibilities (as opposed to the repo, which is dumb):
 * - Resolve `templateKey` → field schema at create time
 * - Enforce ownership (every read/write checks the calling user owns the board)
 * - Validate card values against the board's field schema
 * - Compute card positions on move / reorder (read-modify-write at service layer)
 * - Throw `AppError` for not-found / validation / forbidden cases
 *
 * v1 single-writer assumption: position math is integer-based and re-indexes
 * the target column on move. Concurrent moves on the same column may race; v2
 * will switch to lexorank or row-level locks.
 */
export function createKanbanService(repo: KanbanRepository, log: Logger = noopLogger) {
  // ── Closure helpers (need repo / log) ──

  async function loadBoardOwnedBy(userId: string, boardId: string): Promise<KanbanBoard> {
    const board = await repo.getBoard(boardId);
    if (!board) throw AppError.notFound("Board not found");
    if (board.ownerId !== userId) throw AppError.forbidden("Board not accessible");
    return board;
  }

  async function loadCardOwnedBy(userId: string, cardId: string): Promise<{ card: KanbanCard; board: KanbanBoard }> {
    const card = await repo.getCard(cardId);
    if (!card) throw AppError.notFound("Card not found");
    const board = await loadBoardOwnedBy(userId, card.boardId);
    return { card, board };
  }

  function assertValuesValid(board: KanbanBoard, values: Record<string, FieldValue>): void {
    const errors = validateCardValues(board.fields, values);
    if (errors.length > 0) {
      const msg = errors.map((e) => `${e.fieldKey}: ${e.message}`).join("; ");
      throw AppError.validation(`Invalid card values — ${msg}`);
    }
  }

  /**
   * Insert `movingCardId` at `targetPosition` in the column. Returns the
   * full re-indexed position assignments. `targetPosition` undefined = append.
   *
   * Re-indexes sequentially from 0; integer-only, stable, fine for v1 sizes.
   */
  function computePositionsAfterMove(
    columnCards: KanbanCard[],
    movingCardId: string,
    targetPosition: number | undefined,
  ): CardPositionUpdate[] {
    const remainingIds = columnCards
      .filter((c) => c.id !== movingCardId)
      .sort((a, b) => a.position - b.position)
      .map((c) => c.id);
    const insertAt =
      targetPosition === undefined
        ? remainingIds.length
        : Math.max(0, Math.min(targetPosition, remainingIds.length));
    remainingIds.splice(insertAt, 0, movingCardId);
    return remainingIds.map((id, idx) => ({ cardId: id, position: idx }));
  }

  // ── Public API ──

  return {
    // ── Boards ──

    async listBoards(userId: string): Promise<KanbanBoardSummary[]> {
      return repo.listBoards(userId);
    },

    async getBoardDetail(userId: string, boardId: string): Promise<KanbanBoardDetail> {
      const board = await loadBoardOwnedBy(userId, boardId);
      const cards = await repo.listCardsByBoard(boardId);
      return { board, cards };
    },

    async createBoard(userId: string, input: CreateBoardInput): Promise<KanbanBoard> {
      const template = getBoardTemplate(input.templateKey);
      if (!template) throw AppError.validation(`Unknown templateKey "${input.templateKey}"`);

      const board = await repo.createBoard({
        ownerId: userId,
        name: input.name?.trim() || template.defaultName,
        templateKey: template.key,
        fields: template.fields,
        columnFieldKey: template.columnFieldKey,
      });
      log.info("kanban.board.created", { boardId: board.id, userId, templateKey: template.key });
      return board;
    },

    async updateBoard(userId: string, boardId: string, input: UpdateBoardInput): Promise<KanbanBoard> {
      await loadBoardOwnedBy(userId, boardId);
      const board = await repo.updateBoard(boardId, input);
      log.info("kanban.board.updated", { boardId, userId });
      return board;
    },

    async removeBoard(userId: string, boardId: string): Promise<void> {
      await loadBoardOwnedBy(userId, boardId);
      await repo.removeBoard(boardId);
      log.info("kanban.board.removed", { boardId, userId });
    },

    // ── Cards ──

    async createCard(userId: string, input: CreateCardInput): Promise<KanbanCard> {
      const board = await loadBoardOwnedBy(userId, input.boardId);

      const incomingValues = input.values ?? {};
      assertValuesValid(board, incomingValues);
      const values = withDefaultValues(board.fields, incomingValues);

      // Append at end of the target column (or "no column" bucket if column field is unset).
      const columnValue = (values[board.columnFieldKey] as string | null) ?? null;
      const existing = await repo.listCardsByBoard(board.id);
      const sameColumn = existing.filter((c) => (c.values[board.columnFieldKey] as string | null) === columnValue);
      const position = sameColumn.length;

      const card = await repo.createCard({
        boardId: board.id,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        values,
        position,
      });
      log.info("kanban.card.created", { cardId: card.id, boardId: board.id, userId });
      return card;
    },

    async updateCard(userId: string, cardId: string, input: UpdateCardInput): Promise<KanbanCard> {
      const { card, board } = await loadCardOwnedBy(userId, cardId);

      const patch: { title?: string; description?: string | null; values?: Record<string, FieldValue> } = {};
      if (input.title !== undefined) patch.title = input.title.trim();
      if (input.description !== undefined) patch.description = input.description?.trim() || null;

      if (input.values !== undefined) {
        // Merge patch into existing, then validate the merged record.
        const merged = { ...card.values, ...input.values };
        assertValuesValid(board, merged);
        patch.values = merged;
      }

      const updated = await repo.updateCard(cardId, patch);
      log.info("kanban.card.updated", { cardId, boardId: board.id, userId });
      return updated;
    },

    async moveCard(userId: string, cardId: string, input: MoveCardInput): Promise<KanbanCard> {
      const { card, board } = await loadCardOwnedBy(userId, cardId);

      // The moving card's column value is changing to `input.columnValue`.
      const mergedValues = { ...card.values, [board.columnFieldKey]: input.columnValue };
      assertValuesValid(board, mergedValues);

      const allCards = await repo.listCardsByBoard(board.id);
      const targetColumnCards = allCards.filter(
        (c) => (c.values[board.columnFieldKey] as string | null) === input.columnValue,
      );

      const positionUpdates = computePositionsAfterMove(targetColumnCards, cardId, input.position);
      // moving card always present in the result; non-null assert is fine.
      const movingFinalPosition = positionUpdates.find((u) => u.cardId === cardId)!.position;
      const otherUpdates = positionUpdates.filter((u) => u.cardId !== cardId);

      // updateCard returns the row — saves a redundant getCard round-trip.
      const updated = await repo.updateCard(cardId, { values: mergedValues, position: movingFinalPosition });
      if (otherUpdates.length > 0) await repo.setCardPositions(otherUpdates);

      log.info("kanban.card.moved", { cardId, boardId: board.id, userId, columnValue: input.columnValue });
      return updated;
    },

    async removeCard(userId: string, cardId: string): Promise<void> {
      const { board } = await loadCardOwnedBy(userId, cardId);
      await repo.removeCard(cardId);
      log.info("kanban.card.removed", { cardId, boardId: board.id, userId });
    },
  };
}

export type KanbanServiceInstance = ReturnType<typeof createKanbanService>;
