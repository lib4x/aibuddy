import { create } from "zustand";

import type { PromptDefect, PromptEvaluationScores } from "@zapvol/common";

// ============================================================================
// Types
// ============================================================================

export interface PromptEvaluatorTarget {
  /** Unique key identifying the invoking field */
  id: string;
  /** Current prompt content to evaluate */
  content: string;
  /** Human-readable context summary shown to user */
  contextSummary?: string;
}

export interface PromptEvaluatorResult {
  scores: PromptEvaluationScores;
  defects: PromptDefect[];
  suggestions: string[];
  summary: string;
}

interface PromptEvaluatorState {
  isOpen: boolean;
  target: PromptEvaluatorTarget | null;
}

interface PromptEvaluatorActions {
  open: (target: PromptEvaluatorTarget) => void;
  close: () => void;
  updateContent: (content: string) => void;
}

type PromptEvaluatorStore = PromptEvaluatorState & PromptEvaluatorActions;

// ============================================================================
// Store
// ============================================================================

export const usePromptEvaluatorStore = create<PromptEvaluatorStore>((set) => ({
  isOpen: false,
  target: null,

  open: (target) => set({ isOpen: true, target }),
  close: () => set({ isOpen: false, target: null }),
  updateContent: (content) => set((s) => (s.target ? { target: { ...s.target, content } } : s)),
}));
