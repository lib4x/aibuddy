import type { AgentTransport } from "@aibuddy/app";

export function createAgentTransport(): AgentTransport {
  return {
    send({ messages, chatId, abortSignal }) {
      const stream = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();

          function cleanup() {
            window.electron.off("agent:chunk", onChunk);
            window.electron.off("agent:done", onDone);
            window.electron.off("agent:error", onError);
          }

          function onChunk(chunk: string) {
            controller.enqueue(encoder.encode(chunk));
          }

          function onDone() {
            cleanup();
            controller.close();
          }

          function onError(payload: { error: string }) {
            cleanup();
            controller.error(new Error(payload.error));
          }

          window.electron.on("agent:chunk", onChunk);
          window.electron.on("agent:done", onDone);
          window.electron.on("agent:error", onError);

          void window.electron.invoke("agent:run", { messages, chatId });

          abortSignal?.addEventListener("abort", () => {
            cleanup();
            void window.electron.invoke("agent:abort", chatId);
            controller.close();
          });
        },
      });

      return Promise.resolve(
        new Response(stream, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
    },

    customFetch: createIpcFetch(),
  };
}

/**
 * Custom fetch that intercepts task API calls and routes them through IPC.
 *
 * - POST /api/tasks/:id/messages → agent:run via IPC (streaming SSE response)
 * - GET  /api/tasks/:id/stream  → 204 (no resume support on desktop)
 * - GET  /api/tasks/:id/messages → task:getMessages via IPC
 */
function createIpcFetch(): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method?.toUpperCase() ?? "GET";

    // POST /api/tasks/:id/messages → agent:run (streaming)
    const messagesMatch = url.match(/\/api\/tasks\/([^/]+)\/messages$/);
    if (messagesMatch && method === "POST") {
      const taskId = messagesMatch[1];
      const body = JSON.parse(init?.body as string);

      // Extract modelId from user message metadata if present
      const modelId = body?.message?.metadata?.modelId;

      const stream = new ReadableStream({
        start(controller) {
          const encoder = new TextEncoder();

          function cleanup() {
            window.electron.off("agent:chunk", onChunk);
            window.electron.off("agent:done", onDone);
            window.electron.off("agent:error", onError);
          }

          function onChunk(chunk: string) {
            controller.enqueue(encoder.encode(chunk));
          }

          function onDone() {
            cleanup();
            controller.close();
          }

          function onError(payload: { error: string }) {
            cleanup();
            controller.error(new Error(payload.error));
          }

          window.electron.on("agent:chunk", onChunk);
          window.electron.on("agent:done", onDone);
          window.electron.on("agent:error", onError);

          void window.electron.invoke("agent:run", { message: body, chatId: taskId, modelId });

          init?.signal?.addEventListener("abort", () => {
            cleanup();
            void window.electron.invoke("agent:abort", taskId);
            controller.close();
          });
        },
      });

      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }

    // GET /api/tasks/:id/stream → 204 (no resume on desktop)
    const streamMatch = url.match(/\/api\/tasks\/([^/]+)\/stream$/);
    if (streamMatch) {
      return new Response(null, { status: 204 });
    }

    // Fallback to real fetch
    return globalThis.fetch(input, init);
  }) as typeof globalThis.fetch;
}
