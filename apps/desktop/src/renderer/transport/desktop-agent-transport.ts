import type { AgentTransport } from "@zapvol/app";

export function createDesktopAgentTransport(): AgentTransport {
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
  };
}
