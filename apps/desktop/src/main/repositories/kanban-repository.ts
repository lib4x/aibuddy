import { asc, desc, eq } from "drizzle-orm";

import type { FieldDef, FieldValue, KanbanBoard, KanbanCard } from "@aibuddy/common";
import type { CardPositionUpdate, KanbanRepository, NewBoardData, NewCardData, UpdateCardPatch } from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { kanbanBoard, kanbanCard } from "../db/schemas";

type BoardRow = typeof kanbanBoard.$inferSelect;
type CardRow = typeof kanbanCard.$inferSelect;

function toBoard(row: BoardRow): KanbanBoard {
  return {
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    templateKey: row.templateKey ?? null,
    fields: JSON.parse(row.fields) as FieldDef[],
    columnFieldKey: row.columnFieldKey,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function toCard(row: CardRow): KanbanCard {
  return {
    id: row.id,
    boardId: row.boardId,
    title: row.title,
    description: row.description ?? null,
    values: JSON.parse(row.values) as Record<string, FieldValue>,
    position: row.position,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export function createKanbanRepository(db: DesktopDatabase): KanbanRepository {
  return {
    // ── Boards ──

    async listBoards(userId) {
      return db
        .select()
        .from(kanbanBoard)
        .where(eq(kanbanBoard.ownerId, userId))
        .orderBy(desc(kanbanBoard.updatedAt))
        .all()
        .map(toBoard);
    },

    async getBoard(boardId) {
      const row = db.select().from(kanbanBoard).where(eq(kanbanBoard.id, boardId)).get();
      return row ? toBoard(row) : null;
    },

    async createBoard(data: NewBoardData) {
      const id = crypto.randomUUID();
      const now = Date.now();
      db.insert(kanbanBoard)
        .values({
          id,
          ownerId: data.ownerId,
          name: data.name,
          templateKey: data.templateKey,
          fields: JSON.stringify(data.fields),
          columnFieldKey: data.columnFieldKey,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const row = db.select().from(kanbanBoard).where(eq(kanbanBoard.id, id)).get();
      if (!row) throw new Error("Board insert failed");
      return toBoard(row);
    },

    async updateBoard(boardId, patch) {
      const updates: Record<string, unknown> = { updatedAt: Date.now() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.fields !== undefined) updates.fields = JSON.stringify(patch.fields);
      if (patch.templateKey !== undefined) updates.templateKey = patch.templateKey;

      db.update(kanbanBoard).set(updates).where(eq(kanbanBoard.id, boardId)).run();
      const row = db.select().from(kanbanBoard).where(eq(kanbanBoard.id, boardId)).get();
      if (!row) throw new Error("Board not found after update");
      return toBoard(row);
    },

    async removeBoard(boardId) {
      // Manual cascade: SQLite schema doesn't declare FK constraints, so delete cards first.
      db.delete(kanbanCard).where(eq(kanbanCard.boardId, boardId)).run();
      db.delete(kanbanBoard).where(eq(kanbanBoard.id, boardId)).run();
    },

    // ── Cards ──

    async listCardsByBoard(boardId) {
      return db
        .select()
        .from(kanbanCard)
        .where(eq(kanbanCard.boardId, boardId))
        .orderBy(asc(kanbanCard.position), asc(kanbanCard.createdAt))
        .all()
        .map(toCard);
    },

    async getCard(cardId) {
      const row = db.select().from(kanbanCard).where(eq(kanbanCard.id, cardId)).get();
      return row ? toCard(row) : null;
    },

    async createCard(data: NewCardData) {
      const id = crypto.randomUUID();
      const now = Date.now();
      db.insert(kanbanCard)
        .values({
          id,
          boardId: data.boardId,
          title: data.title,
          description: data.description,
          values: JSON.stringify(data.values),
          position: data.position,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const row = db.select().from(kanbanCard).where(eq(kanbanCard.id, id)).get();
      if (!row) throw new Error("Card insert failed");
      return toCard(row);
    },

    async updateCard(cardId, patch: UpdateCardPatch) {
      const updates: Record<string, unknown> = { updatedAt: Date.now() };
      if (patch.title !== undefined) updates.title = patch.title;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.values !== undefined) updates.values = JSON.stringify(patch.values);
      if (patch.position !== undefined) updates.position = patch.position;

      db.update(kanbanCard).set(updates).where(eq(kanbanCard.id, cardId)).run();
      const row = db.select().from(kanbanCard).where(eq(kanbanCard.id, cardId)).get();
      if (!row) throw new Error("Card not found after update");
      return toCard(row);
    },

    async removeCard(cardId) {
      db.delete(kanbanCard).where(eq(kanbanCard.id, cardId)).run();
    },

    async setCardPositions(updates: CardPositionUpdate[]) {
      if (updates.length === 0) return;
      const now = Date.now();
      // better-sqlite3 is synchronous; use a transaction for atomicity.
      db.transaction((tx) => {
        for (const u of updates) {
          tx.update(kanbanCard).set({ position: u.position, updatedAt: now }).where(eq(kanbanCard.id, u.cardId)).run();
        }
      });
    },
  };
}
