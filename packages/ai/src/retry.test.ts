/**
 * retry — provider/transport error classifier + bounded retry wrapper. Verifies
 * the classifier's retryable/terminal verdicts (incl. undici cause-chain
 * flattening) and that withProviderRetry backs off, fails fast, and honors abort.
 */

import { describe, expect, it, vi } from "vitest";

import { isRetryableError, withProviderRetry } from "./retry";

describe("isRetryableError", () => {
  it("classifies transient provider / transport failures as retryable", () => {
    for (const msg of [
      "Overloaded",
      "429 Too Many Requests",
      "rate limit exceeded",
      "503 Service Unavailable",
      "provider returned error",
      "fetch failed",
      "socket hang up",
      "ECONNRESET",
      "getaddrinfo ENOTFOUND api.example.com",
      "Anthropic stream ended before message_stop",
      "The operation timed out",
      "You can retry your request",
    ]) {
      expect(isRetryableError(new Error(msg)), msg).toBe(true);
    }
  });

  it("classifies quota / billing exhaustion as terminal (wins over retryable text)", () => {
    for (const msg of [
      "insufficient_quota",
      "You are out of budget",
      "quota exceeded",
      "billing hard limit reached",
      // Even when the string also contains a retryable token, the terminal bank wins.
      "quota exceeded — 429 too many requests",
    ]) {
      expect(isRetryableError(new Error(msg)), msg).toBe(false);
    }
  });

  it("treats unrelated / deterministic errors as non-retryable", () => {
    expect(isRetryableError(new Error("invalid JSON schema in tool input"))).toBe(false);
    expect(isRetryableError(new TypeError("cannot read properties of undefined"))).toBe(false);
    expect(isRetryableError("some string error")).toBe(false);
    expect(isRetryableError(undefined)).toBe(false);
  });

  it("sees undici's real reason hidden in error.cause (flattened by formatErrorLine)", () => {
    // Top-level message alone ("request to model failed") matches nothing; the
    // retryable signal lives only in the cause chain — the exact undici shape.
    const cause = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" });
    const err = Object.assign(new Error("request to model failed"), { cause });
    expect(isRetryableError(new Error("request to model failed"))).toBe(false); // control
    expect(isRetryableError(err)).toBe(true);
  });
});

describe("withProviderRetry", () => {
  const retryable = () => new Error("503 service unavailable");

  it("returns the first result without retrying on success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    await expect(withProviderRetry(fn, { baseDelayMs: 1 })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries a transient failure then succeeds", async () => {
    const fn = vi.fn().mockRejectedValueOnce(retryable()).mockResolvedValue("recovered");
    await expect(withProviderRetry(fn, { baseDelayMs: 1 })).resolves.toBe("recovered");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("fails fast on a non-retryable error (one call, rethrows the original)", async () => {
    const terminal = new Error("insufficient_quota");
    const fn = vi.fn().mockRejectedValue(terminal);
    await expect(withProviderRetry(fn, { baseDelayMs: 1 })).rejects.toBe(terminal);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("exhausts maxRetries then throws (initial + maxRetries attempts)", async () => {
    const fn = vi.fn().mockRejectedValue(retryable());
    await expect(withProviderRetry(fn, { maxRetries: 2, baseDelayMs: 1 })).rejects.toThrow("service unavailable");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry when maxRetries is 0", async () => {
    const fn = vi.fn().mockRejectedValue(retryable());
    await expect(withProviderRetry(fn, { maxRetries: 0, baseDelayMs: 1 })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("stops retrying when the signal aborts during backoff", async () => {
    const controller = new AbortController();
    const fn = vi.fn().mockRejectedValue(retryable());
    // Abort right as the first backoff is scheduled — the sleep sees an aborted
    // signal and rejects, so no further attempt runs.
    const onRetry = vi.fn(() => controller.abort());

    await expect(
      withProviderRetry(fn, { maxRetries: 5, baseDelayMs: 10_000, signal: controller.signal, onRetry }),
    ).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("emits onRetry with an increasing 1-indexed attempt and exponential delay", async () => {
    const fn = vi.fn().mockRejectedValue(retryable());
    const seen: Array<{ attempt: number; delayMs: number }> = [];
    await expect(
      withProviderRetry(fn, {
        maxRetries: 3,
        baseDelayMs: 1,
        onRetry: (attempt, delayMs) => seen.push({ attempt, delayMs }),
      }),
    ).rejects.toThrow();
    expect(seen).toEqual([
      { attempt: 1, delayMs: 1 },
      { attempt: 2, delayMs: 2 },
      { attempt: 3, delayMs: 4 },
    ]);
  });
});
