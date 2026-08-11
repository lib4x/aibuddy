import {
  findOrphanedCardValues,
  getBoardTemplate,
  hydrateBoardFromTemplate,
  validateBoardSchema,
  validateCardValues,
  withDefaultValues,
  type CreateBoardInput,
  type CreateCardInput,
  type FieldDef,
  type FieldValue,
  type KanbanBoard,
  type KanbanBoardDetail,
  type KanbanBoardSummary,
  type KanbanCard,
  type MoveCardInput,
  type UpdateBoardInput,
  type UpdateCardInput,
} from "@aibuddy/common";

import { AppError } from "../app-error";
import { getLogger } from "../logger";
import type { CardPositionUpdate, KanbanRepository, UpdateBoardPatch } from "../repositories/kanban-repository";
import type { BoardHooksRegistry } from "./kanban-hooks";

const log = getLogger("kanban-service");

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

/**
 * Structural equality check for FieldDef[] — `JSON.stringify` is sufficient
 * because FieldDef is a flat, ordered, serializable shape (no functions, no
 * circular refs). Property order is stable between client and server because
 * both build options via `{ ...opt, label, icon, color }` spread.
 */
function sameFields(a: FieldDef[], b: FieldDef[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Public contract of the kanban service — the stable surface both the server
 * and the desktop consume. Authored first; `createKanbanService` must satisfy it.
 */
export interface KanbanService {
  // ── Boards ──
  listBoards(userId: string): Promise<KanbanBoardSummary[]>;
  getBoardDetail(userId: string, boardId: string): Promise<KanbanBoardDetail>;
  createBoard(userId: string, input: CreateBoardInput): Promise<KanbanBoard>;
  updateBoard(userId: string, boardId: string, input: UpdateBoardInput): Promise<KanbanBoard>;
  removeBoard(userId: string, boardId: string): Promise<void>;

  // ── Cards ──
  createCard(userId: string, input: CreateCardInput): Promise<KanbanCard>;
  updateCard(userId: string, cardId: string, input: UpdateCardInput): Promise<KanbanCard>;
  moveCard(userId: string, cardId: string, input: MoveCardInput): Promise<KanbanCard>;
  removeCard(userId: string, cardId: string): Promise<void>;
}

export function createKanbanService(
  repo: KanbanRepository,
  hooksRegistry?: BoardHooksRegistry,
): KanbanService {
  // ── Closure helpers (need repo) ──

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
      targetPosition === undefined ? remainingIds.length : Math.max(0, Math.min(targetPosition, remainingIds.length));
    remainingIds.splice(insertAt, 0, movingCardId);
    return remainingIds.map((id, idx) => ({ cardId: id, position: idx }));
  }

  // ── Public API ──

  return {
    // ── Boards ──

    async listBoards(userId: string): Promise<KanbanBoardSummary[]> {
      const boards = await repo.listBoards(userId);
      // Soft-hydrate icon/color from the live template for boards still
      // pinned to a templateKey — old DB rows pre-dating template visual
      // defaults pick up the latest without a migration.
      return boards.map(hydrateBoardFromTemplate);
    },

    async getBoardDetail(userId: string, boardId: string): Promise<KanbanBoardDetail> {
      const board = await loadBoardOwnedBy(userId, boardId);
      const cards = await repo.listCardsByBoard(boardId);
      return { board: hydrateBoardFromTemplate(board), cards };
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
      return hydrateBoardFromTemplate(board);
    },

    async updateBoard(userId: string, boardId: string, input: UpdateBoardInput): Promise<KanbanBoard> {
      const board = await loadBoardOwnedBy(userId, boardId);

      const patch: UpdateBoardPatch = {};
      if (input.name !== undefined) patch.name = input.name.trim();

      // Field-schema edits: validate shape, then check existing cards for orphans.
      // We don't allow `columnFieldKey` swaps in this revision — only edits to the
      // current column field's options (and other field definitions) are accepted.
      //
      // Defensive no-op detection — if the client sent back fields identical to
      // what's persisted (e.g. user opened the editor and clicked Save without
      // changing anything), skip the validation pass AND the `templateKey` flip.
      // Otherwise the localized `name` would lose its template-i18n fallback
      // (`boardDisplayName` falls back via templateKey to the template's
      // localized name) for no real reason.
      if (input.fields !== undefined && !sameFields(board.fields, input.fields)) {
        const newFields: FieldDef[] = input.fields;
        const schemaErrors = validateBoardSchema(newFields, board.columnFieldKey);
        if (schemaErrors.length > 0) {
          throw AppError.validation(`Invalid board schema — ${schemaErrors.map((e) => e.message).join("; ")}`);
        }

        const cards = await repo.listCardsByBoard(boardId);
        const orphans = findOrphanedCardValues(newFields, cards);
        if (orphans.length > 0) {
          const sample = orphans
            .slice(0, 5)
            .map((o) => `${o.fieldKey}="${String(o.orphanedValue)}" (${o.reason})`)
            .join(", ");
          throw AppError.conflict(
            `Schema change would orphan ${orphans.length} card value(s). Migrate or clear cards first. Sample: ${sample}`,
          );
        }

        patch.fields = newFields;
        // Once a user-derived schema diverges from its source template, mark as customized.
        if (board.templateKey !== null) patch.templateKey = null;
      }

      const updated = await repo.updateBoard(boardId, patch);
      log.info("kanban.board.updated", {
        boardId,
        userId,
        schemaChanged: input.fields !== undefined,
        renamed: input.name !== undefined,
      });
      return hydrateBoardFromTemplate(updated);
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

      // Capture the previous column value BEFORE the merge so the hook gets
      // accurate `from`. Same-column moves (reorder within column) keep
      // `from === to` — the hook is allowed to filter on that.
      const prevColumnValue = (card.values[board.columnFieldKey] as string | null) ?? null;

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

      // Fire per-template side effects AFTER persist. Registry catches +
      // logs all errors — hook failures never propagate back to the caller.
      if (hooksRegistry) {
        hooksRegistry.fireCardMoved({
          board,
          card: updated,
          from: prevColumnValue,
          to: input.columnValue,
          userId,
        });
      }

      return updated;
    },

    async removeCard(userId: string, cardId: string): Promise<void> {
      const { board } = await loadCardOwnedBy(userId, cardId);
      await repo.removeCard(cardId);
      log.info("kanban.card.removed", { cardId, boardId: board.id, userId });
    },
  };
}
