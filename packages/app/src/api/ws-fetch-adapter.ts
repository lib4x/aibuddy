/**
 * WebSocket fetch adapter for AI SDK `DefaultChatTransport`.
 *
 * Lets the existing `DefaultChatTransport` (which expects HTTP POST → SSE response)
 * talk to a WS-based task stream endpoint instead of HTTP, without the transport
 * or `useChat` knowing. We synthesize a streaming Response whose body contains
 * SSE-formatted frames built from incoming `task:stream:frame` WS messages.
 *
 * Wire format equivalence: AI SDK v6 UI Message Stream frames are JSON objects;
 * SSE wraps each as `data: <JSON>\n\n`; WS carries the same JSON inside a
 * `{ type: "task:stream:frame", taskId, frame }` envelope. We just re-wrap.
 */

import { UI_MESSAGE_STREAM_HEADERS } from "ai";

import type { WsServerMessage } from "@aibuddy/common";

import { wsClient } from "@/hooks/use-websocket";

interface SendBody {
  id: string;
  trigger?: string;
  messageId?: string;
  message?: unknown;
  toolInvocations?: unknown;
}

/**
 * Build a `fetch`-compatible function that routes task message POSTs through WebSocket.
 *
 * Matches the signature `DefaultChatTransport` invokes with: `fetch(url, init)`.
 * `init.body` is a stringified `SendMessagesRequest` body (see `buildSendMessagesRequest`).
 */
export function createWsFetch(): typeof globalThis.fetch {
  return async (_input, init) => {
    if (!init?.body || typeof init.body !== "string") {
      throw new Error("[ws-fetch] request body missing or not a string");
    }

    const body = JSON.parse(init.body) as SendBody;
    const taskId = body.id;
    if (!taskId) throw new Error("[ws-fetch] request body missing task id");

    const encoder = new TextEncoder();

    let unsubscribe: (() => void) | null = null;
    let abortListener: (() => void) | null = null;

    const cleanup = () => {
      unsubscribe?.();
      unsubscribe = null;
      if (abortListener && init.signal) {
        init.signal.removeEventListener("abort", abortListener);
        abortListener = null;
      }
    };

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const onMessage = (msg: WsServerMessage) => {
          switch (msg.type) {
            case "task:stream:frame":
              if (msg.taskId !== taskId) return;
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(msg.frame)}\n\n`));
              return;
            case "task:stream:end":
              if (msg.taskId !== taskId) return;
              controller.close();
              cleanup();
              return;
            case "task:stream:error":
              if (msg.taskId !== taskId) return;
              controller.error(new Error(msg.message || "task stream error"));
              cleanup();
              return;
          }
        };

        unsubscribe = wsClient.subscribe(onMessage);

        // Abort only detaches this consumer — it does NOT force-abort the server run.
        // Mirrors SSE: when the HTTP connection drops (unmount / task switch), the server
        // keeps running and the result is picked up on next load. Explicit user stop goes
        // through the HTTP /abort endpoint, same as SSE.
        if (init.signal) {
          abortListener = () => {
            try {
              controller.close();
            } catch {
              // already closed
            }
            cleanup();
          };
          init.signal.addEventListener("abort", abortListener);
        }

        try {
          await wsClient.ensureConnected();
        } catch (err) {
          const message = err instanceof Error ? err.message : "WebSocket unavailable";
          controller.error(new Error(message));
          cleanup();
          return;
        }

        wsClient.send({ type: "task:stream:start", taskId, body });
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: UI_MESSAGE_STREAM_HEADERS,
    });
  };
}
