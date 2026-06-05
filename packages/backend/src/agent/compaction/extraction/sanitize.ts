/**
 * Pre-LLM defensive sanitizer.
 *
 * Goal: `JSON.stringify(sanitizeForLLM(x))` MUST NOT throw, ever. Three
 * failure modes we guard against:
 *
 * 1. Circular references — direct or transitive. Replaced with a marker
 * `{ "__sanitized": "circular" }`.
 * 2. `BigInt` values — `JSON.stringify` throws on these natively. Coerce
 * to string.
 * 3. Oversize payloads — a single tool output containing a 5 MB string
 * blows past LLM context. Truncate to `MAX_STRING_LEN` and append
 * `…[truncated N chars]` so the model can detect the elision.
 *
 * The sanitizer is **pure** — does not touch deps / IO / logger. Failure to
 * sanitize is treated as a code bug per `.claude/design/compaction-decision-log.md` §11.
 */

const MAX_STRING_LEN = 50_000;
const MAX_ARRAY_LEN = 1_000;

export function sanitizeForLLM<T>(value: T): T {
  const seen = new WeakSet<object>();
  return walk(value, seen) as T;
}

function walk(value: unknown, seen: WeakSet<object>): unknown {
  // -- Primitives & special-cased non-objects --
  if (value === null || value === undefined) return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return truncateString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "function" || typeof value === "symbol") return undefined;

  // -- Date → ISO string (default JSON.stringify behavior, but explicit) --
  if (value instanceof Date) return value.toISOString();

  // -- Anything else must be an object — check for cycle --
  if (typeof value !== "object") return value;
  if (seen.has(value)) return { __sanitized: "circular" };
  seen.add(value);

  // -- Array --
  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY_LEN).map((v) => walk(v, seen));
    if (value.length > MAX_ARRAY_LEN) {
      out.push({ __sanitized: "truncated_array", droppedCount: value.length - MAX_ARRAY_LEN });
    }
    return out;
  }

  // -- Buffer / TypedArray / Map / Set → represent as marker (LLM doesn't need bytes) --
  if (value instanceof Map) {
    return { __sanitized: "map", size: value.size };
  }
  if (value instanceof Set) {
    return { __sanitized: "set", size: value.size };
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return { __sanitized: "binary", byteLength: getByteLength(value) };
  }

  // -- Plain object --
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const inner = (value as Record<string, unknown>)[key];
    const sanitized = walk(inner, seen);
    if (sanitized !== undefined) out[key] = sanitized;
  }
  return out;
}

function truncateString(s: string): string {
  if (s.length <= MAX_STRING_LEN) return s;
  return `${s.slice(0, MAX_STRING_LEN)}…[truncated ${s.length - MAX_STRING_LEN} chars]`;
}

function getByteLength(v: ArrayBufferView | ArrayBuffer): number {
  if (v instanceof ArrayBuffer) return v.byteLength;
  return v.byteLength;
}
