import { z } from "zod";

// ── Field schema (mirrors types/kanban.ts) ──

const fieldColorSchema = z.enum(["primary", "info", "success", "warning", "purple", "destructive", "muted"]);

const selectOptionSchema = z.object({
  value: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  icon: z.string().min(1).max(40).optional(),
  color: fieldColorSchema.optional(),
});

const badgeOptionSchema = selectOptionSchema.extend({
  color: fieldColorSchema,
});

const fieldDefBase = {
  key: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[a-z][a-z0-9_]*$/, "Field key must be snake_case starting with a letter"),
  label: z.string().min(1).max(120),
};

export const fieldDefSchema = z.discriminatedUnion("type", [
  z.object({ ...fieldDefBase, type: z.literal("text"), maxLen: z.number().int().positive().max(10_000).optional() }),
  z.object({ ...fieldDefBase, type: z.literal("single_select"), options: z.array(selectOptionSchema).min(1).max(50) }),
  z.object({ ...fieldDefBase, type: z.literal("badge"), options: z.array(badgeOptionSchema).min(1).max(20) }),
  z.object({
    ...fieldDefBase,
    type: z.literal("date"),
    minDate: z.string().optional(),
    maxDate: z.string().optional(),
  }),
  z.object({ ...fieldDefBase, type: z.literal("checkbox") }),
  z.object({
    ...fieldDefBase,
    type: z.literal("number"),
    format: z.enum(["plain", "currency"]).optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  }),
  z.object({
    ...fieldDefBase,
    type: z.literal("contact"),
    maxLen: z.number().int().positive().max(255).optional(),
  }),
]);

export const fieldValueSchema = z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]);

// ── API request bodies ──

export const createBoardSchema = z.object({
  /** A template key from the BOARD_TEMPLATES registry. */
  templateKey: z.string().min(1),
  /** Override the template's defaultName. Optional. */
  name: z.string().min(1).max(120).optional(),
});

export const updateBoardSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  /**
   * Replace the board's field schema wholesale. Service validates the new
   * shape against existing cards and rejects updates that would orphan
   * single_select / badge values (caller must migrate cards first).
   */
  fields: z.array(fieldDefSchema).min(1).max(50).optional(),
});

export const createCardSchema = z.object({
  boardId: z.string().uuid(),
  title: z.string().min(1).max(255),
  description: z.string().max(10_000).nullish(),
  /** Partial values — server fills missing keys with null. */
  values: z.record(z.string(), fieldValueSchema).optional(),
});

export const updateCardSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  description: z.string().max(10_000).nullish().optional(),
  /** Partial patch — only listed keys are updated. */
  values: z.record(z.string(), fieldValueSchema).optional(),
});

export const moveCardSchema = z.object({
  /** New value to write to the board's columnFieldKey. */
  columnValue: z.string().min(1),
  /** New zero-indexed position within the target column. Omit to append to end. */
  position: z.number().int().nonnegative().optional(),
});

// ── Inferred input types ──

export type CreateBoardInput = z.infer<typeof createBoardSchema>;
export type UpdateBoardInput = z.infer<typeof updateBoardSchema>;
export type CreateCardInput = z.infer<typeof createCardSchema>;
export type UpdateCardInput = z.infer<typeof updateCardSchema>;
export type MoveCardInput = z.infer<typeof moveCardSchema>;
