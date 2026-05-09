import { z } from "zod";

/**
 * Agent tool input schemas for the `kanban` tool group.
 *
 * Naming convention: snake_case fields (matches save_memory, write_todos, etc.)
 * — distinct from API request schemas in `kanban.ts` which use camelCase.
 *
 * The `values` record keys MUST match the board's FieldDef.key (snake_case
 * identifiers like `current_company`, `is_honeybee`). Validation against the
 * board schema happens in the service layer.
 */

const fieldValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const valuesRecordSchema = z
  .record(z.string(), fieldValueSchema)
  .describe(
    "Field values keyed by FieldDef.key. For single_select / badge fields, value must be one of the field's option `value` strings (exact match, snake_case).",
  );

// ── list_kanban_boards ──

export const listKanbanBoardsInputSchema = z.object({});

// ── get_kanban_board ──

export const getKanbanBoardInputSchema = z.object({
  board_id: z.string().min(1).describe("Board ID returned by list_kanban_boards"),
});

// ── create_kanban_card ──

export const createKanbanCardInputSchema = z.object({
  board_id: z.string().min(1).describe("Target board ID"),
  title: z.string().trim().min(1).max(255).describe("Card title — short, scannable, identifies the entity"),
  description: z
    .string()
    .max(10_000)
    .optional()
    .describe("Optional longer description / notes shown in the edit dialog"),
  values: valuesRecordSchema.optional().describe(
    "Initial field values. Omit to create a card in the default column (first option of columnFieldKey).",
  ),
});

// ── update_kanban_card ──

export const updateKanbanCardInputSchema = z.object({
  card_id: z.string().min(1).describe("Card ID to update"),
  title: z.string().trim().min(1).max(255).optional(),
  description: z.string().max(10_000).nullish().optional().describe("Pass null to clear; omit to leave unchanged"),
  values: valuesRecordSchema
    .optional()
    .describe("Partial patch — only listed keys are updated. Pass null as a field's value to clear it."),
});

// ── move_kanban_card ──

export const moveKanbanCardInputSchema = z.object({
  card_id: z.string().min(1).describe("Card ID to move"),
  column_value: z
    .string()
    .min(1)
    .describe(
      "Target column — the `value` of one of the columnFieldKey field's options (e.g. \"evaluated\", not the label \"Evaluated\")",
    ),
  position: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe("0-indexed position within the target column. Omit to append to end."),
});

export type ListKanbanBoardsInput = z.infer<typeof listKanbanBoardsInputSchema>;
export type GetKanbanBoardInput = z.infer<typeof getKanbanBoardInputSchema>;
export type CreateKanbanCardInput = z.infer<typeof createKanbanCardInputSchema>;
export type UpdateKanbanCardInput = z.infer<typeof updateKanbanCardInputSchema>;
export type MoveKanbanCardInput = z.infer<typeof moveKanbanCardInputSchema>;
