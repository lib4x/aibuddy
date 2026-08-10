import { asc, eq } from "drizzle-orm";

import type { CardPositionUpdate, KanbanRepository, NewBoardData, NewCardData, UpdateCardPatch } from "@aibuddy/backend";

import type { Database } from "@/db";
import { kanbanBoard, kanbanCard } from "@/db/schemas";
import { toBoard, toCard } from "@/mappers/kanban-mapper";

export function createKanbanRepository(db: Database): KanbanRepository {
  return {
    // ── Boards ──

    async listBoards(userId) {
      const rows = await db.query.kanbanBoard.findMany({
        where: eq(kanbanBoard.ownerId, userId),
        orderBy: (t, { desc }) => desc(t.updatedAt),
      });
      return rows.map(toBoard);
    },

    async getBoard(boardId) {
      const row = await db.query.kanbanBoard.findFirst({
        where: eq(kanbanBoard.id, boardId),
      });
      return row ? toBoard(row) : null;
    },

    async createBoard(data: NewBoardData) {
      const [row] = await db
        .insert(kanbanBoard)
        .values({
          ownerId: data.ownerId,
          name: data.name,
          templateKey: data.templateKey,
          fields: data.fields,
          columnFieldKey: data.columnFieldKey,
        })
        .returning();
      return toBoard(row);
    },

    async updateBoard(boardId, patch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.fields !== undefined) updates.fields = patch.fields;
      if (patch.templateKey !== undefined) updates.templateKey = patch.templateKey;

      const [row] = await db.update(kanbanBoard).set(updates).where(eq(kanbanBoard.id, boardId)).returning();
      return toBoard(row);
    },

    async removeBoard(boardId) {
      await db.delete(kanbanBoard).where(eq(kanbanBoard.id, boardId));
    },

    // ── Cards ──

    async listCardsByBoard(boardId) {
      const rows = await db.query.kanbanCard.findMany({
        where: eq(kanbanCard.boardId, boardId),
        orderBy: (t) => [asc(t.position), asc(t.createdAt)],
      });
      return rows.map(toCard);
    },

    async getCard(cardId) {
      const row = await db.query.kanbanCard.findFirst({
        where: eq(kanbanCard.id, cardId),
      });
      return row ? toCard(row) : null;
    },

    async createCard(data: NewCardData) {
      const [row] = await db
        .insert(kanbanCard)
        .values({
          boardId: data.boardId,
          title: data.title,
          description: data.description,
          values: data.values,
          position: data.position,
        })
        .returning();
      return toCard(row);
    },

    async updateCard(cardId, patch: UpdateCardPatch) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (patch.title !== undefined) updates.title = patch.title;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.values !== undefined) updates.values = patch.values;
      if (patch.position !== undefined) updates.position = patch.position;

      const [row] = await db.update(kanbanCard).set(updates).where(eq(kanbanCard.id, cardId)).returning();
      return toCard(row);
    },

    async removeCard(cardId) {
      await db.delete(kanbanCard).where(eq(kanbanCard.id, cardId));
    },

    async setCardPositions(updates: CardPositionUpdate[]) {
      if (updates.length === 0) return;
      await db.transaction(async (tx) => {
        const now = new Date();
        for (const u of updates) {
          await tx.update(kanbanCard).set({ position: u.position, updatedAt: now }).where(eq(kanbanCard.id, u.cardId));
        }
      });
    },
  };
}
