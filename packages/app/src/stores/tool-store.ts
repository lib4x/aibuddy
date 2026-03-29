import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { ToolStreamChunk } from "@zapvol/common";

// ============================================================================
// Types
// ============================================================================

interface ToolState {
  /** Currently selected tool call id (shown in panel/modal) */
  activeToolCallId: string | null;
  /** Accumulated stream chunks per toolCallId */
  streamChunks: Map<string, ToolStreamChunk[]>;
}

interface ToolActions {
  setActiveToolCallId: (id: string | null) => void;
  appendStreamChunk: (toolCallId: string, chunk: ToolStreamChunk) => void;
  clearStreamChunks: (toolCallId: string) => void;
  clearAll: () => void;
}

type ToolStore = ToolState & ToolActions;

// ============================================================================
// Store
// ============================================================================

export const useToolStore = create<ToolStore>((set) => ({
  activeToolCallId: null,
  streamChunks: new Map(),

  setActiveToolCallId: (id) => set({ activeToolCallId: id }),

  appendStreamChunk: (toolCallId, chunk) =>
    set((s) => {
      const next = new Map(s.streamChunks);
      const existing = next.get(toolCallId) ?? [];
      next.set(toolCallId, [...existing, chunk]);
      return { streamChunks: next };
    }),

  clearStreamChunks: (toolCallId) =>
    set((s) => {
      const next = new Map(s.streamChunks);
      next.delete(toolCallId);
      return { streamChunks: next };
    }),

  clearAll: () => set({ activeToolCallId: null, streamChunks: new Map() }),
}));

// ============================================================================
// Atomic hooks
// ============================================================================

export const useActiveToolCallId = () => useToolStore((s) => s.activeToolCallId);

export const useToolStreamChunks = (toolCallId: string | null) =>
  useToolStore((s) => (toolCallId ? (s.streamChunks.get(toolCallId) ?? []) : []));

export const useToolActions = () =>
  useToolStore(
    useShallow((s) => ({
      setActiveToolCallId: s.setActiveToolCallId,
      appendStreamChunk: s.appendStreamChunk,
      clearStreamChunks: s.clearStreamChunks,
      clearAll: s.clearAll,
    })),
  );
