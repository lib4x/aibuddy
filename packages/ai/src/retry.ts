/**
 * Provider / transport error retry — a classifier for transient AI-provider and
 * network failures, plus a small policy-driven wrapper built on top of it.
 *
 * The two pattern banks below distill which provider / transport error *strings*
 * are transient (worth a retry) vs terminal (fail fast). They feed
 * {@link isRetryableError}, which {@link withProviderRetry} uses to decide whether
 * to back off and try again.
 *
 * Scope: this classifies PROVIDER / TRANSPORT errors only. Context-length overflow
 * is a separate, deterministic failure (`ContextLengthError`, handled at the agent
 * boundary) — retrying never helps, and it cannot reach the one-shot AI helpers
 * that use this wrapper (they run no compaction), so it is intentionally not
 * referenced here (keeps this util free of an agent-layer dependency).
 */

import { formatErrorLine } from "@aibuddy/errors";

function buildProviderErrorPattern(patterns: readonly string[]): RegExp {
  return new RegExp(patterns.join("|"), "i");
}

/**
 * Terminal provider limits — quota / budget / billing exhaustion. Checked FIRST
 * (wins over the retryable bank); these are account/subscription state, not
 * transient throttles, so retrying only burns time. `insufficient_quota` is
 * OpenAI's billing code; the rest cover common gateway wording.
 */
const NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN = buildProviderErrorPattern([
  "insufficient_quota",
  "out of budget",
  "quota exceeded",
  "billing",
]);

/** Transient provider / transport failures worth a bounded retry. */
const RETRYABLE_PROVIDER_ERROR_PATTERN = buildProviderErrorPattern([
  // Provider load, HTTP status, and server-side transient failures.
  "overloaded",
  "rate.?limit",
  "too many requests",
  "429",
  "500",
  "502",
  "503",
  "504",
  "524",
  "service.?unavailable",
  "server.?error",
  "internal.?error",
  // Wrapper/proxy text for transient upstream failures (e.g. OpenRouter
  // "Provider returned error" responses).
  "provider.?returned.?error",

  // Network, proxy, and fetch transport failures. undici hides the real reason
  // behind `TypeError: terminated` in `error.cause`; `formatErrorLine` flattens
  // the cause chain so these match (e.g. "other side closed [UND_ERR_SOCKET]").
  "network.?error",
  "connection.?error",
  "connection.?refused",
  "connection.?lost",
  "other side closed",
  "fetch failed",
  "getaddrinfo",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNRESET",
  "upstream.?connect",
  "reset before headers",
  "socket hang up",
  "socket connection was closed",
  "timed? out",
  "timeout",
  "terminated",

  // Premature stream endings from SDKs / transports (Anthropic can throw
  // "stream ended before message_stop"; Bedrock/Smithy an HTTP/2 no-response).
  "ended without",
  "stream ended before message_stop",
  "stream ended before a terminal response event",
  "http2 request did not get a response",

  // Explicit retry guidance emitted mid-stream by provider responses.
  "you can retry your request",
  "try your request again",
  "please retry your request",

  // gRPC-based providers (e.g. NVIDIA NIM behind gateway / OpenRouter).
  "ResourceExhausted",
]);

/**
 * Classify whether a thrown error looks like a transient provider / transport
 * failure (safe to retry) vs a terminal one (fail fast).
 *
 * Reads the flattened error line (via {@link formatErrorLine}) so undici's real
 * cause — hidden behind `TypeError: terminated` in `error.cause` — is visible to
 * the patterns. Terminal quota / billing limits win over the retryable bank.
 */
export function isRetryableError(error: unknown): boolean {
  const line = formatErrorLine(error);
  if (NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN.test(line)) return false;
  return RETRYABLE_PROVIDER_ERROR_PATTERN.test(line);
}

/** Default bounded-retry policy for one-shot provider calls. */
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;

class RetryAbortError extends Error {
  constructor() {
    super("Aborted during retry backoff");
    this.name = "RetryAbortError";
  }
}

/** Resolvable, abortable delay. Rejects with {@link RetryAbortError} if the signal fires. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RetryAbortError());
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new RetryAbortError());
      },
      { once: true },
    );
  });
}

export interface ProviderRetryOptions {
  /** Max retry attempts after the initial call (0 = no retries). Defaults to {@link DEFAULT_MAX_RETRIES}. */
  maxRetries?: number;
  /** Base backoff in ms; per-attempt delay is `baseDelayMs * 2^(attempt-1)`. Defaults to {@link DEFAULT_RETRY_BASE_DELAY_MS}. */
  baseDelayMs?: number;
  /** Aborts the backoff sleep. Callers should also pass this to the wrapped call so an in-flight request cancels too. */
  signal?: AbortSignal;
  /** Emitted before each backoff sleep (1-indexed `attempt`) — e.g. for logging. */
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

/**
 * Run an async provider call with bounded exponential-backoff retry on transient
 * errors.
 *
 * Retries only when {@link isRetryableError} matches; terminal errors (quota,
 * validation, aborts) throw immediately. If the signal aborts — before a call or
 * during a backoff sleep — the wrapper stops and throws (never retries a cancelled
 * call). This is the single retry authority for its callers, so the wrapped call
 * should disable the SDK's own retry (`maxRetries: 0`) to avoid compounding.
 */
export async function withProviderRetry<T>(fn: () => Promise<T>, options: ProviderRetryOptions = {}): Promise<T> {
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  const { signal, onRetry } = options;

  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      // Abort is terminal — never retry a cancelled call.
      if (signal?.aborted) throw error;
      if (attempt >= maxRetries || !isRetryableError(error)) throw error;

      attempt++;
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      onRetry?.(attempt, delayMs, error);
      // A RetryAbortError here (signal fired mid-backoff) propagates as the terminal outcome.
      await sleep(delayMs, signal);
    }
  }
}
