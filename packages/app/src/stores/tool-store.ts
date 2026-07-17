import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { ToolStreamChunk } from "@zapvol/common";

// ============================================================================
// Types
// ============================================================================

/**
 * Deliverables panel — the task-level "成果" view (single identity, always whole-task scope).
 * Shares the workspace slot with the per-tool detail (mutually exclusive). `previewPath` set =
 * previewing that file; null = the overview list. Entry points differ only in landing spot:
 * header button → overview; a complete card's file → that file's preview (traversal spans all).
 */
export interface DeliverablesPanelState {
  taskId: string;
  previewPath: string | null;
}

interface ToolState {
  /** Currently selected tool call id (shown in panel/modal) */
  activeToolCallId: string | null;
  /** Task-level deliverables view (null = not shown). Mutually exclusive with activeToolCallId. */
  deliverablesPanel: DeliverablesPanelState | null;
  /** Accumulated stream chunks per toolCallId */
  streamChunks: Map<string, ToolStreamChunk[]>;
  /**
   * User-overridden inline-expand state per toolCallId. When absent, the row
   * derives its expanded state from the auto-policy (latest streaming tool is
   * expanded, completed tools collapse). When present, the explicit boolean
   * wins until the user toggles it again.
   */
  expandOverrides: Map<string, boolean>;
}

interface ToolActions {
  setActiveToolCallId: (id: string | null) => void;
  /** Open the deliverables view (clears any active tool — they share the slot). */
  openDeliverables: (state: DeliverablesPanelState) => void;
  /** Change which file is previewed (null = back to the overview list). */
  setDeliverablesPreview: (path: string | null) => void;
  closeDeliverables: () => void;
  appendStreamChunk: (toolCallId: string, chunk: ToolStreamChunk) => void;
  clearStreamChunks: (toolCallId: string) => void;
  /** Toggle (or explicitly set) the user's inline-expand override for one tool. */
  toggleExpand: (toolCallId: string, force?: boolean) => void;
  clearAll: () => void;
}

type ToolStore = ToolState & ToolActions;

// ============================================================================
// Store
// ============================================================================

export const useToolStore = create<ToolStore>((set) => ({
  activeToolCallId: null,
  deliverablesPanel: null,
  streamChunks: new Map(),
  expandOverrides: new Map(),

  // Selecting a tool takes over the workspace slot from the deliverables view.
  setActiveToolCallId: (id) =>
    set(id !== null ? { activeToolCallId: id, deliverablesPanel: null } : { activeToolCallId: id }),

  openDeliverables: (state) => set({ deliverablesPanel: state, activeToolCallId: null }),

  setDeliverablesPreview: (path) =>
    set((s) => (s.deliverablesPanel ? { deliverablesPanel: { ...s.deliverablesPanel, previewPath: path } } : {})),

  closeDeliverables: () => set({ deliverablesPanel: null }),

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

  toggleExpand: (toolCallId, force) =>
    set((s) => {
      const next = new Map(s.expandOverrides);
      if (force === undefined) {
        // Toggle: if explicit override exists, flip it; else flip vs current
        // implicit state by assuming "not expanded" so first user click expands.
        const cur = next.get(toolCallId);
        next.set(toolCallId, cur === undefined ? true : !cur);
      } else {
        next.set(toolCallId, force);
      }
      return { expandOverrides: next };
    }),

  clearAll: () =>
    set({ activeToolCallId: null, deliverablesPanel: null, streamChunks: new Map(), expandOverrides: new Map() }),
}));

// ============================================================================
// Atomic hooks
// ============================================================================

export const useActiveToolCallId = () => useToolStore((s) => s.activeToolCallId);

export const useDeliverablesPanel = () => useToolStore((s) => s.deliverablesPanel);

export const useToolStreamChunks = (toolCallId: string | null) =>
  useToolStore((s) => (toolCallId ? (s.streamChunks.get(toolCallId) ?? []) : []));

/**
 * Returns the user's explicit expand override for a tool call, or `undefined`
 * if the user has not toggled it. Callers combine with auto-policy:
 *   effective = override ?? (state in active phase)
 */
export const useToolExpandOverride = (toolCallId: string) => useToolStore((s) => s.expandOverrides.get(toolCallId));

export const useToolActions = () =>
  useToolStore(
    useShallow((s) => ({
      setActiveToolCallId: s.setActiveToolCallId,
      openDeliverables: s.openDeliverables,
      setDeliverablesPreview: s.setDeliverablesPreview,
      closeDeliverables: s.closeDeliverables,
      appendStreamChunk: s.appendStreamChunk,
      clearStreamChunks: s.clearStreamChunks,
      toggleExpand: s.toggleExpand,
      clearAll: s.clearAll,
    })),
  );
