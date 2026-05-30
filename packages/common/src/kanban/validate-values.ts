import type { FieldDef, FieldValue } from "../types/kanban";
import { resolveDateBound, startOfDay } from "./date-bounds";

export interface FieldValidationError {
  fieldKey: string;
  message: string;
}

/**
 * Validate a partial card values record against a board's field schema.
 *
 * Rules:
 * - Unknown keys → error (caller must drop or fix)
 * - `null` is always allowed (= cleared)
 * - Type mismatch → error
 * - `single_select` / `badge`: value must be a defined option's `value`
 * - `date`: must be a string (ISO 8601 format check left to zod at API edge)
 * - Missing keys are NOT errors — cards may carry partial values
 *
 * Returns an empty array when valid.
 */
export function validateCardValues(fields: FieldDef[], values: Record<string, FieldValue>): FieldValidationError[] {
  const errors: FieldValidationError[] = [];
  const fieldByKey = new Map(fields.map((f) => [f.key, f]));

  for (const [key, value] of Object.entries(values)) {
    const def = fieldByKey.get(key);
    if (!def) {
      errors.push({ fieldKey: key, message: `Unknown field "${key}"` });
      continue;
    }
    if (value === null) continue;

    switch (def.type) {
      case "text": {
        if (typeof value !== "string") {
          errors.push({ fieldKey: key, message: `Expected string, got ${typeof value}` });
        } else if (def.maxLen !== undefined && value.length > def.maxLen) {
          errors.push({ fieldKey: key, message: `Exceeds max length ${def.maxLen}` });
        }
        break;
      }
      case "single_select":
      case "badge": {
        if (typeof value !== "string") {
          errors.push({ fieldKey: key, message: `Expected option value (string), got ${typeof value}` });
        } else if (!def.options.some((o) => o.value === value)) {
          const allowed = def.options.map((o) => o.value).join(", ");
          errors.push({ fieldKey: key, message: `"${value}" is not a valid option (allowed: ${allowed})` });
        }
        break;
      }
      case "date": {
        if (typeof value !== "string") {
          errors.push({ fieldKey: key, message: `Expected ISO date string, got ${typeof value}` });
          break;
        }
        const d = new Date(value);
        if (isNaN(d.getTime())) {
          errors.push({ fieldKey: key, message: `Invalid ISO date "${value}"` });
          break;
        }
        const dDay = startOfDay(d);
        const min = resolveDateBound(def.minDate);
        if (min && dDay < startOfDay(min)) {
          errors.push({
            fieldKey: key,
            message: `Date must be on or after ${startOfDay(min).toISOString().slice(0, 10)}`,
          });
        }
        const max = resolveDateBound(def.maxDate);
        if (max && dDay > startOfDay(max)) {
          errors.push({
            fieldKey: key,
            message: `Date must be on or before ${startOfDay(max).toISOString().slice(0, 10)}`,
          });
        }
        break;
      }
      case "checkbox": {
        if (typeof value !== "boolean") {
          errors.push({ fieldKey: key, message: `Expected boolean, got ${typeof value}` });
        }
        break;
      }
      case "number": {
        if (typeof value !== "number") {
          errors.push({ fieldKey: key, message: `Expected number, got ${typeof value}` });
          break;
        }
        if (!Number.isFinite(value)) {
          errors.push({ fieldKey: key, message: `Number must be finite` });
          break;
        }
        // Storage is always integer — currency stores minor units (cents),
        // plain stores the literal integer. Float values are a client bug.
        if (!Number.isInteger(value)) {
          errors.push({ fieldKey: key, message: `Number must be an integer` });
          break;
        }
        if (def.min !== undefined && value < def.min) {
          errors.push({ fieldKey: key, message: `Value must be >= ${def.min}` });
        }
        if (def.max !== undefined && value > def.max) {
          errors.push({ fieldKey: key, message: `Value must be <= ${def.max}` });
        }
        break;
      }
      case "contact": {
        if (typeof value !== "string") {
          errors.push({ fieldKey: key, message: `Expected contact name (string), got ${typeof value}` });
        } else if (def.maxLen !== undefined && value.length > def.maxLen) {
          errors.push({ fieldKey: key, message: `Exceeds max length ${def.maxLen}` });
        }
        break;
      }
    }
  }

  return errors;
}

/**
 * Fill missing field keys in a values record with `null`.
 * Useful when persisting a new card so every defined field is materialized.
 */
export function withDefaultValues(fields: FieldDef[], values: Record<string, FieldValue>): Record<string, FieldValue> {
  const result: Record<string, FieldValue> = { ...values };
  for (const def of fields) {
    if (!(def.key in result)) result[def.key] = null;
  }
  return result;
}
