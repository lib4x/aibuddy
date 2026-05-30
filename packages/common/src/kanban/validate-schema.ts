import type { FieldDef, KanbanCard } from "../types/kanban";

/**
 * Pure validators for a proposed board field schema. Used by the kanban
 * service before persisting a board update so storage is never written with
 * a broken schema.
 *
 * Two checks happen in sequence:
 * 1. `validateBoardSchema` — schema-internal: unique keys, columnFieldKey
 *    resolves to a single_select field, no duplicate option values.
 * 2. `findOrphanedCardValues` — schema-vs-data: any card value that would
 *    point to a now-removed field key or option value. The service throws
 *    `AppError.conflict` listing offending cards so the caller can migrate.
 *
 * Pure — no IO, no throwing. Caller decides how to react.
 */

export interface SchemaValidationError {
  message: string;
}

export function validateBoardSchema(fields: FieldDef[], columnFieldKey: string): SchemaValidationError[] {
  const errors: SchemaValidationError[] = [];

  const seenKeys = new Set<string>();
  for (const f of fields) {
    if (seenKeys.has(f.key)) {
      errors.push({ message: `Duplicate field key "${f.key}"` });
    }
    seenKeys.add(f.key);
  }

  const colField = fields.find((f) => f.key === columnFieldKey);
  if (!colField) {
    errors.push({ message: `columnFieldKey "${columnFieldKey}" not found in fields` });
  } else if (colField.type !== "single_select") {
    errors.push({
      message: `columnFieldKey must reference a single_select field (got "${colField.type}")`,
    });
  }

  for (const f of fields) {
    if (f.type === "single_select" || f.type === "badge") {
      const seen = new Set<string>();
      for (const opt of f.options) {
        if (seen.has(opt.value)) {
          errors.push({ message: `Duplicate option value "${opt.value}" in field "${f.key}"` });
        }
        seen.add(opt.value);
      }
    }
  }

  return errors;
}

export interface OrphanedCardValue {
  cardId: string;
  fieldKey: string;
  orphanedValue: unknown;
  reason: "field_removed" | "option_removed";
}

/**
 * Compare existing card values against a proposed `newFields` schema and
 * return every value that would become invalid. A value is orphaned when:
 * - its field key no longer exists in `newFields`, OR
 * - the field still exists but is a single_select / badge and the value is
 *   no longer one of its option values.
 *
 * `null` values are always allowed and never reported.
 */
export function findOrphanedCardValues(newFields: FieldDef[], cards: KanbanCard[]): OrphanedCardValue[] {
  const fieldByKey = new Map(newFields.map((f) => [f.key, f]));
  const orphans: OrphanedCardValue[] = [];

  for (const card of cards) {
    for (const [key, value] of Object.entries(card.values)) {
      if (value === null || value === undefined) continue;

      const def = fieldByKey.get(key);
      if (!def) {
        orphans.push({ cardId: card.id, fieldKey: key, orphanedValue: value, reason: "field_removed" });
        continue;
      }

      if ((def.type === "single_select" || def.type === "badge") && typeof value === "string") {
        if (!def.options.some((o) => o.value === value)) {
          orphans.push({ cardId: card.id, fieldKey: key, orphanedValue: value, reason: "option_removed" });
        }
      }
    }
  }

  return orphans;
}
