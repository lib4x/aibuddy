import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const kanbanBoard = sqliteTable(
  "kanban_board",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    name: text("name").notNull(),
    /** Source template key; null = user-customized. */
    templateKey: text("template_key"),
    /** JSON-encoded FieldDef[]. */
    fields: text("fields").notNull(),
    columnFieldKey: text("column_field_key").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("kanban_board_owner_id_idx").on(t.ownerId)],
);

export const kanbanCard = sqliteTable(
  "kanban_card",
  {
    id: text("id").primaryKey(),
    boardId: text("board_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    /** JSON-encoded Record<string, FieldValue>.
     *  DB column is `field_values` because `VALUES` is a SQL reserved word. */
    values: text("field_values").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("kanban_card_board_id_idx").on(t.boardId),
    index("kanban_card_board_position_idx").on(t.boardId, t.position),
  ],
);
