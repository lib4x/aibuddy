import { create } from "zustand";

import type { AITextRequest, PromptDefect, PromptEvaluationScores } from "@aibuddy/common";

import { useAIAssistantStore } from "./ai-assistant-store";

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
  /** Optional agent context — flows through to the evaluator request body. */
  agentContext?: AITextRequest["context"];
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
  /** Sync latest agent context (e.g. fresh tools selection) while panel is open. */
  updateAgentContext: (agentContext: AITextRequest["context"]) => void;
}

type PromptEvaluatorStore = PromptEvaluatorState & PromptEvaluatorActions;

// ============================================================================
// Store
// ============================================================================

export const usePromptEvaluatorStore = create<PromptEvaluatorStore>((set) => ({
  isOpen: false,
  target: null,

  open: (target) => {
    // Mutual exclusion: only one side panel may be active at a time.
    useAIAssistantStore.getState().close();
    set({ isOpen: true, target });
  },
  close: () => set({ isOpen: false, target: null }),
  updateContent: (content) => set((s) => (s.target ? { target: { ...s.target, content } } : s)),
  updateAgentContext: (agentContext) => set((s) => (s.target ? { target: { ...s.target, agentContext } } : s)),
}));
