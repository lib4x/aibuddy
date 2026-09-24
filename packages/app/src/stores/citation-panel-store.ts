import { create } from "zustand";

import type { KnowledgeCitationTarget } from "@aibuddy/common";

import { useAIAssistantStore } from "./ai-assistant-store";
import { usePromptEvaluatorStore } from "./prompt-evaluator-store";

export interface CitationPanelTarget extends KnowledgeCitationTarget {
  /** The chip's label ("WI-ASM-012 Rev.D §4.2 p.7") — shown while the document loads. */
  label: string;
}

interface CitationPanelStore {
  target: CitationPanelTarget | null;
  open: (target: CitationPanelTarget) => void;
  close: () => void;
}

/**
 * The knowledge-citation side panel — opened by clicking a `kb://` citation chip in
 * an agent answer, it shows the cited page of the original. One side panel at a
 * time, so opening it closes the AI assistant / prompt evaluator.
 */
export const useCitationPanelStore = create<CitationPanelStore>((set) => ({
  target: null,
  open: (target) => {
    useAIAssistantStore.getState().close();
    usePromptEvaluatorStore.getState().close();
    set({ target });
  },
  close: () => set({ target: null }),
}));
