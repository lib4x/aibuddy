import type { FieldDef, FieldValue, KanbanBoard, KanbanCard } from "@aibuddy/common";

import type { kanbanBoard, kanbanCard } from "@/db/schemas";

type BoardRow = typeof kanbanBoard.$inferSelect;
type CardRow = typeof kanbanCard.$inferSelect;

export function toBoard(row: BoardRow): KanbanBoard {
  return {
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    templateKey: row.templateKey ?? null,
    fields: row.fields as FieldDef[],
    columnFieldKey: row.columnFieldKey,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toCard(row: CardRow): KanbanCard {
  return {
    id: row.id,
    boardId: row.boardId,
    title: row.title,
    description: row.description ?? null,
    values: row.values as Record<string, FieldValue>,
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
