/**
 * UIMessageChunk <-> JSON codec for the stream buffer.
 *
 * The stream buffer stores opaque `string` entries, so it stays transport-neutral:
 * the SSE path and the WS path both write serialized chunks and read them back,
 * then format the last hop differently (SSE event-stream vs WS JSON frame).
 * Shared by the server (task-orchestrator SSE, chat WS) and desktop (loopback SSE).
 */

import type { UIMessageChunk } from "ai";

/** Serialize an agent chunk stream into JSON strings for the buffer. */
export function chunksToJson(source: ReadableStream): ReadableStream<string> {
  return source.pipeThrough(
    new TransformStream<unknown, string>({
      transform(chunk, controller) {
        controller.enqueue(JSON.stringify(chunk));
      },
    }),
  );
}

/** Parse buffered JSON strings back into UIMessageChunks for the last-hop formatter. */
export function jsonToChunks(source: ReadableStream<string>): ReadableStream<UIMessageChunk> {
  return source.pipeThrough(
    new TransformStream<string, UIMessageChunk>({
      transform(json, controller) {
        controller.enqueue(JSON.parse(json) as UIMessageChunk);
      },
    }),
  );
}
