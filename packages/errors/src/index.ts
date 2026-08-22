// Business error class thrown by services (AppError.notFound/.validation/…).
export { AppError } from "./app-error";

// Agent main-loop boundary error — context-length overflow (raised by compaction).
export {
  ContextLengthError,
  CONTEXT_LENGTH_CODE,
  isContextLengthError,
  describeContextLength,
  type ContextLengthDescription,
} from "./context-length";

/**
 * Flatten an error (and its `cause` chain) into a log- / metadata-friendly shape.
 *
 * Motivation: Node's global `fetch` (undici) throws `TypeError: terminated` on a
 * premature stream close and hides the real reason in `.cause` — e.g. a
 * `SocketError: other side closed` with `code: "UND_ERR_SOCKET"`, or a
 * `BodyTimeoutError` with `code: "UND_ERR_BODY_TIMEOUT"`. Logging only
 * `error.message` collapses all of these to the useless string `"terminated"`.
 * `describeError` walks the chain so the actual cause + error code survive into
 * logs and persisted metadata.
 */

/** A flattened, JSON-serializable view of an error and its cause chain. */
export interface ErrorDetail {
  /**
   * Top-level message. Kept under the key `message` (not `error`) so the
   * client's `formatError` picks it up unchanged when this object is stored in
   * assistant `metadata.error`.
   */
  message: string;
  /** Constructor name, e.g. "TypeError", "SocketError" — omitted for plain "Error". */
  name?: string;
  /** Node / undici error code, e.g. "UND_ERR_SOCKET", "ECONNRESET", "EPIPE". */
  code?: string;
  /**
   * `.cause` chain flattened outermost→innermost, each link as
   * `"Name: message [code]"`, joined with " ← ". This is where undici's real
   * failure reason surfaces.
   */
  cause?: string;
  /** Throw-site stack (first few frames only — full stacks are noise in logs). */
  stack?: string;
}

/** Guard against pathological / cyclic `cause` chains. */
const MAX_CAUSE_DEPTH = 5;

function codeOf(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** One `"Name: message [code]"` segment for a cause-chain link. */
function describeLink(err: unknown): string {
  if (err instanceof Error) {
    const label = err.name && err.name !== "Error" ? `${err.name}: ${err.message}` : err.message;
    const code = codeOf(err);
    return code ? `${label} [${code}]` : label;
  }
  return typeof err === "string" ? err : (JSON.stringify(err) ?? String(err));
}

export function describeError(err: unknown): ErrorDetail {
  if (!(err instanceof Error)) {
    return { message: typeof err === "string" ? err : (JSON.stringify(err) ?? "Unknown error") };
  }

  const detail: ErrorDetail = { message: err.message || err.name || "Unknown error" };
  if (err.name && err.name !== "Error") detail.name = err.name;
  const code = codeOf(err);
  if (code) detail.code = code;

  // Walk `.cause` outermost→innermost; `seen` breaks cycles, depth caps runaway chains.
  const chain: string[] = [];
  const seen = new Set<unknown>([err]);
  let cause: unknown = (err as { cause?: unknown }).cause;
  let depth = 0;
  while (cause != null && depth < MAX_CAUSE_DEPTH && !seen.has(cause)) {
    seen.add(cause);
    chain.push(describeLink(cause));
    cause = cause instanceof Error ? (cause as { cause?: unknown }).cause : undefined;
    depth += 1;
  }
  if (chain.length > 0) detail.cause = chain.join(" ← ");

  if (err.stack) detail.stack = err.stack.split("\n").slice(0, 4).join("\n");

  return detail;
}

/**
 * One-line human string for user-facing surfaces (WS failure push, task status)
 * — the message plus the innermost cause when present, e.g.
 * `"terminated (SocketError: other side closed [UND_ERR_SOCKET])"`.
 */
export function formatErrorLine(err: unknown): string {
  const detail = describeError(err);
  return detail.cause ? `${detail.message} (${detail.cause})` : detail.message;
}
