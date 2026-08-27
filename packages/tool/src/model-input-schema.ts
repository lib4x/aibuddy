import { zodSchema, type Schema } from "ai";
import { z } from "zod";

/**
 * Recursively drop `null` values from a model-authored payload.
 *
 * An LLM has two ways to say "this optional field has no value": omit the key, or
 * emit an explicit `null`. Zod's `.optional()` accepts the first (`undefined`) but
 * REJECTS the second — so a tool call like `{ "token": null }` fails schema
 * validation with `AI_InvalidToolInputError`. Normalizing `null` → absent before
 * validation makes the model's two spellings of "absent" equivalent.
 */
function stripModelNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripModelNulls);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (val !== null) out[key] = stripModelNulls(val);
    }
    return out;
  }
  return value;
}

/**
 * Like ai's `zodSchema()`, but tolerant of the model emitting `null` for an
 * `.optional()` field. Use this for every tool whose input the MODEL authors —
 * especially rich, optional-heavy payloads (a match verdict, a company research
 * object) where the model routinely nulls the fields it has nothing for.
 *
 * The generated JSON Schema and the inferred input type are unchanged — only the
 * parse step is relaxed. `null` is stripped to "absent" so it never leaks past the
 * boundary into the clean `T | undefined` domain types.
 */
export function modelInputSchema<T>(schema: z.ZodType<T>): Schema<T> {
  return zodSchema(z.preprocess(stripModelNulls, schema));
}
