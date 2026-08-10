import { create } from "zustand";

import type { AITextAction } from "@aibuddy/common";

import { usePromptEvaluatorStore } from "./prompt-evaluator-store";

// ============================================================================
// Types
// ============================================================================

export interface AIAssistantTarget {
  /** Unique key identifying the invoking field */
  id: string;
  /** Current text content of the field */
  content: string;
  /** Custom title (e.g. "优化提示词", "润色描述") */
  title?: string;
  /** Action keys available — panel renders labels via i18n */
  actions: AITextAction[];
  /** API endpoint override (default: "/api/ai/text/stream") */
  api?: string;
  /** Extra body data merged into every request — caller controls server-side logic */
  extraBody?: Record<string, unknown>;
  /** Human-readable summary of what context is being sent (shown to user) */
  contextSummary?: string;
}

export interface AIAssistantResult {
  /** Which target produced this result */
  targetId: string;
  /** Which action was executed */
  action: AITextAction;
  /** The generated content */
  content: string;
}

interface AIAssistantState {
  isOpen: boolean;
  target: AIAssistantTarget | null;
  /** Final result after user clicks Apply — caller consumes via useEffect */
  result: AIAssistantResult | null;
}

interface AIAssistantActions {
  open: (target: AIAssistantTarget) => void;
  close: () => void;
  /** Sync latest content from the invoking field while panel is open */
  updateContent: (content: string) => void;
  /** Sync latest extraBody (e.g. fresh agent capabilities) while panel is open — replaces existing extraBody. */
  updateExtraBody: (extraBody: Record<string, unknown>) => void;
  /** Panel writes result when user clicks Apply */
  setResult: (result: AIAssistantResult) => void;
  /** Caller clears result after consuming */
  clearResult: () => void;
}

type AIAssistantStore = AIAssistantState & AIAssistantActions;

// ============================================================================
// Store
// ============================================================================

export const useAIAssistantStore = create<AIAssistantStore>((set) => ({
  isOpen: false,
  target: null,
  result: null,

  open: (target) => {
    // Mutual exclusion: only one side panel may be active at a time.
    usePromptEvaluatorStore.getState().close();
    set({ isOpen: true, target, result: null });
  },
  close: () => set({ isOpen: false, target: null }),
  updateContent: (content) => set((s) => (s.target ? { target: { ...s.target, content } } : s)),
  updateExtraBody: (extraBody) => set((s) => (s.target ? { target: { ...s.target, extraBody } } : s)),
  setResult: (result) => set({ result, isOpen: false, target: null }),
  clearResult: () => set({ result: null }),
}));
