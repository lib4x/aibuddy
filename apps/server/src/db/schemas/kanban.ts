import { relations } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Kanban Board — typed-fields generic kanban (mechanism only; domain content
// lives in @aibuddy/common/kanban/templates/).
// ============================================================================

export const kanbanBoard = pgTable(
  "kanban_board",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    /** Source template key (e.g. "hr.candidate_pipeline"); null = user-customized. */
    templateKey: varchar("template_key", { length: 64 }),
    /** Array of FieldDef (see @aibuddy/common types/kanban.ts). */
    fields: jsonb("fields").notNull(),
    /** Field key whose value determines the kanban column. References a single_select field. */
    columnFieldKey: varchar("column_field_key", { length: 60 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("kanban_board_owner_id_idx").on(t.ownerId)],
);

// ============================================================================
// Kanban Card
// ============================================================================

export const kanbanCard = pgTable(
  "kanban_card",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => kanbanBoard.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    /** Record<string, FieldValue> validated against board.fields by service layer.
     *  DB column is `field_values` (not `values`) because `VALUES` is a SQL reserved word. */
    values: jsonb("field_values").notNull(),
    /** Sort key within a column (ascending). v1 integer; lexorank later. */
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("kanban_card_board_id_idx").on(t.boardId),
    index("kanban_card_board_position_idx").on(t.boardId, t.position),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const kanbanBoardRelations = relations(kanbanBoard, ({ one, many }) => ({
  owner: one(user, { fields: [kanbanBoard.ownerId], references: [user.id] }),
  cards: many(kanbanCard),
}));

export const kanbanCardRelations = relations(kanbanCard, ({ one }) => ({
  board: one(kanbanBoard, { fields: [kanbanCard.boardId], references: [kanbanBoard.id] }),
}));
