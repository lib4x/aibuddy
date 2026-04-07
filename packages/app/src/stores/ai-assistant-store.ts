import { create } from "zustand";

import type { AITextAction } from "@zapvol/common";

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

  open: (target) => set({ isOpen: true, target, result: null }),
  close: () => set({ isOpen: false, target: null }),
  updateContent: (content) => set((s) => (s.target ? { target: { ...s.target, content } } : s)),
  setResult: (result) => set({ result, isOpen: false, target: null }),
  clearResult: () => set({ result: null }),
}));
