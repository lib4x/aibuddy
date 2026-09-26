import { DESKTOP_LOOPBACK_ORIGIN } from "@aibuddy/common";
import type { AgentTransport } from "@aibuddy/app";

/** Desktop loopback HTTP base — the in-process createApp server (see main/local-api-server.ts). */
const LOOPBACK = DESKTOP_LOOPBACK_ORIGIN;

/** The launch token the loopback requires on every request (see main/local-api-server.ts). */
function withLaunchToken(init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${window.electron.localApiToken}`);
  return { ...init, headers };
}

/**
 * Rewrite an app API request (relative `/api/*`, or one bound to the renderer
 * origin) onto the desktop loopback server, then fetch it. Non-API URLs pass
 * through untouched. This is what lets the renderer's `DefaultChatTransport`
 * (which POSTs `/api/tasks/:id/messages`) reach the loopback and consume its SSE
 * response — exactly the transport the web renderer uses.
 */
function toLoopbackFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let apiPath: string | null = null;
  try {
    const u = new URL(raw, LOOPBACK);
    if (u.pathname.startsWith("/api/")) apiPath = u.pathname + u.search;
  } catch {
    // Non-URL input — fall through to a passthrough fetch.
  }
  if (!apiPath) return globalThis.fetch(input, init);
  const target = LOOPBACK + apiPath;
  if (typeof input === "string" || input instanceof URL) return globalThis.fetch(target, withLaunchToken(init));
  // Request object — rebind it onto the loopback URL (preserves method/body/headers/signal).
  const request = new Request(target, input);
  return globalThis.fetch(request, withLaunchToken({ ...init, headers: init?.headers ?? request.headers }));
}

export function createAgentTransport(): AgentTransport {
  return {
    // `send` (agent/chat path, POST /api/agent) points at the loopback too; desktop
    // chat is not wired yet, so this is currently unused but kept consistent with web.
    send({ messages, chatId, abortSignal }) {
      return fetch(`${LOOPBACK}/api/agent`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages, chatId }),
        signal: abortSignal,
      });
    },

    // Task streaming: DefaultChatTransport's POST /api/tasks/:id/messages flows through
    // here → the loopback SSE route. No IPC, no bespoke desktop stream plumbing.
    customFetch: toLoopbackFetch as typeof globalThis.fetch,
  };
}
