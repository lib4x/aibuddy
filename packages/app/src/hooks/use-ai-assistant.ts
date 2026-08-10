import { useEffect } from "react";

import type { AITextAction } from "@aibuddy/common";

import type { AIAssistantResult } from "@/stores/ai-assistant-store";
import { useAIAssistantStore } from "@/stores/ai-assistant-store";

interface AIAssistantOpenOptions {
  /** Override API endpoint (default: "/api/ai/text/stream") */
  api?: string;
  /** Extra body data merged into every request */
  extraBody?: Record<string, unknown>;
  /** Human-readable summary shown to user (e.g. "Agent: coding / Tools: 12") */
  contextSummary?: string;
}

/**
 * Hook for invoking the universal AI assistant.
 *
 * Usage:
 * ```
 * const assistant = useAIAssistant({
 *   id: "agent-prompt-123",
 *   actions: ["generate", "optimize"],
 *   onResult: (r) => { setContent(r.content); setDirty(true); },
 * });
 *
 * // Simple — uses default endpoint
 * assistant.open(content);
 *
 * // Custom — caller controls API and context
 * assistant.open(content, {
 *   api: `/api/agents/${agentId}/prompts/ai/stream`,
 *   extraBody: { agentName, agentDescription, tools },
 * });
 * ```
 */
export function useAIAssistant(config: {
  id: string;
  /** Panel title (e.g. "优化提示词") — falls back to generic "AI 助手" */
  title?: string;
  actions: AITextAction[];
  onResult: (result: AIAssistantResult) => void;
}) {
  const store = useAIAssistantStore();

  // Monitor result and consume it
  useEffect(() => {
    if (store.result && store.result.targetId === config.id) {
      config.onResult(store.result);
      store.clearResult();
    }
  }, [store.result]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    open: (content: string, options?: AIAssistantOpenOptions) => {
      store.open({
        id: config.id,
        content,
        title: config.title,
        actions: config.actions,
        api: options?.api,
        extraBody: options?.extraBody,
        contextSummary: options?.contextSummary,
      });
    },
    close: store.close,
    isActive: store.isOpen && store.target?.id === config.id,
  };
}
