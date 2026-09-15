/**
 * SSE keep-alive — inject a comment frame during idle so a long agent silence (e.g. a 20s+ tool call producing no chunks)
 * doesn't let a proxy / client idle-timeout close the connection and trigger a spurious reconnect.
 *
 * Idle-triggered on purpose: the timer only fires after `intervalMs` with NO data,
 * which means we're between complete SSE frames (a mid-frame read would have reset the timer).
 * So the injected `: keep-alive\n\n` can never split a `data:` frame.
 *
 * `: ...` is a standard SSE comment — the client's SSE parser ignores it, so it
 * never reaches the UI message stream.
 */

const DEFAULT_INTERVAL_MS = 15_000;
const KEEPALIVE_FRAME = new TextEncoder().encode(": keep-alive\n\n");

/** Wrap an SSE `Response` so it emits a keep-alive comment during idle gaps. */
export function withSseKeepalive(response: Response, intervalMs = DEFAULT_INTERVAL_MS): Response {
  const src = response.body;
  if (!src) return response;

  const reader = src.getReader();
  let idle: ReturnType<typeof setTimeout> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const arm = () => {
        clearTimeout(idle);
        idle = setTimeout(() => {
          try {
            controller.enqueue(KEEPALIVE_FRAME);
          } catch {
            /* stream closed */
          }
          arm();
        }, intervalMs);
      };
      arm();

      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
            arm(); // reset on real data → keep-alive only fires during genuine silence
          }
          controller.close();
        } catch (error) {
          try {
            controller.error(error);
          } catch {
            /* already errored/closed */
          }
        } finally {
          clearTimeout(idle);
        }
      })();
    },
    cancel(reason) {
      clearTimeout(idle);
      void reader.cancel(reason);
    },
  });

  // `no-transform` tells Cloudflare (and any proxy) to pass the event-stream through
  // untouched — no compression, no buffering. Without it CF may gzip/brotli the stream,
  // which forces buffering: chunks (and our keep-alive comments) pile up instead of
  // flushing, stalling the connection until the QUIC/HTTP2 session resets mid-stream.
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-cache, no-transform");

  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
