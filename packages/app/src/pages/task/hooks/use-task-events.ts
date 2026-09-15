import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { DataPartEvent, extractDataPartEvent, type DataParts, type ToolStreamChunk } from "@aibuddy/common";

import { useTaskUIActions } from "@/stores/task-ui-store";
import { useToolActions } from "@/stores/tool-store";

/**
 * Handles data-part events for a streaming task.
 *
 * Only processes onData events — onFinish / onError are handled inline
 * in the page (mirrors myna architecture).
 */
export function useTaskEvents(taskId: string) {
  const { setTaskAgentStatus } = useTaskUIActions();
  const { appendStreamChunks } = useToolActions();
  const queryClient = useQueryClient();

  // Coalesce TOOL_STREAM chunks into one store write per animation frame. A busy fan-out of
  // subagents emits chunks far faster than a frame; flushing each one individually made the
  // per-chunk `[...existing, chunk]` copy the main-thread bottleneck (O(M²), ×N concurrent).
  // Buffering keeps the SSE handler O(1) and batches the copy + React notification per frame.
  const bufferRef = useRef<Map<string, ToolStreamChunk[]>>(new Map());
  const rafRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    rafRef.current = null;
    const buffered = bufferRef.current;
    if (buffered.size === 0) return;
    bufferRef.current = new Map();
    for (const [id, chunks] of buffered) appendStreamChunks(id, chunks);
  }, [appendStreamChunks]);

  // Drain any pending chunks on unmount so the last frame isn't dropped.
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      flush();
    },
    [flush],
  );

  /**
   * Process custom data-part events received via the AI SDK stream.
   * Passed directly to useChat's onData callback.
   */
  const handleDataEvent = useCallback(
    (data: unknown) => {
      const part = data as { type: string; data?: unknown };
      const eventType = extractDataPartEvent(part);

      switch (eventType) {
        case DataPartEvent.AGENT_STATE: {
          const payload = part.data as DataParts[typeof DataPartEvent.AGENT_STATE] | undefined;
          if (payload) {
            setTaskAgentStatus(taskId, { type: payload.type, text: payload.text });
          } else {
            setTaskAgentStatus(taskId, null);
          }
          break;
        }
        case DataPartEvent.TITLE_UPDATED: {
          const payload = part.data as DataParts[typeof DataPartEvent.TITLE_UPDATED] | undefined;
          if (payload?.taskId && payload?.title) {
            void queryClient.invalidateQueries({ queryKey: ["task", "detail", payload.taskId] });
            void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
          }
          break;
        }
        case DataPartEvent.NOTIFICATION: {
          const payload = part.data as DataParts[typeof DataPartEvent.NOTIFICATION] | undefined;
          if (payload?.message) {
            if (payload.level === "error") toast.error(payload.message);
            else if (payload.level === "warning") toast.warning(payload.message);
            else toast.info(payload.message);
          }
          break;
        }
        case DataPartEvent.TOOL_STREAM: {
          const payload = part.data as DataParts[typeof DataPartEvent.TOOL_STREAM] | undefined;
          if (payload?.toolCallId && payload?.chunk) {
            const existing = bufferRef.current.get(payload.toolCallId);
            if (existing) existing.push(payload.chunk);
            else bufferRef.current.set(payload.toolCallId, [payload.chunk]);
            if (rafRef.current === null) rafRef.current = requestAnimationFrame(flush);
          }
          break;
        }
      }
    },
    [taskId, setTaskAgentStatus, flush, queryClient],
  );

  return { handleDataEvent };
}
