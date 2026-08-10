import type { AITextRequest } from "@aibuddy/common";

import { usePromptEvaluatorStore } from "@/stores/prompt-evaluator-store";

interface PromptEvaluatorOpenOptions {
  contextSummary?: string;
  /** Agent capability context — flows into the evaluator request body so evaluation can reference real tools. */
  agentContext?: AITextRequest["context"];
}

/**
 * Hook for invoking the prompt evaluator panel.
 *
 * Usage:
 * ```
 * const evaluator = usePromptEvaluator({ id: "agent-prompt-123" });
 * evaluator.open(currentContent, { contextSummary: "Agent: coding", agentContext: {...} });
 * ```
 */
export function usePromptEvaluator(config: { id: string }) {
  const store = usePromptEvaluatorStore();

  return {
    open: (content: string, options?: PromptEvaluatorOpenOptions) => {
      store.open({
        id: config.id,
        content,
        contextSummary: options?.contextSummary,
        agentContext: options?.agentContext,
      });
    },
    close: store.close,
    isActive: store.isOpen && store.target?.id === config.id,
  };
}
