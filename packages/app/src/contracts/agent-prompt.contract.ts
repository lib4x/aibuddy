import type { AgentPrompt, PromptAIResult } from "@zapvol/common";

export interface AgentPromptService {
  listPrompts(agentId: string): Promise<AgentPrompt[]>;
  getPrompt(agentId: string, promptId: string): Promise<AgentPrompt>;
  createPrompt(
    agentId: string,
    data: { content: string; note?: string; publish?: boolean; activate?: boolean },
  ): Promise<AgentPrompt>;
  updatePrompt(
    agentId: string,
    promptId: string,
    data: { content?: string; score?: number | null; note?: string | null },
  ): Promise<AgentPrompt>;
  publishPrompt(agentId: string, promptId: string, data: { activate?: boolean }): Promise<AgentPrompt>;
  activatePrompt(agentId: string, promptId: string): Promise<AgentPrompt>;
  deletePrompt(agentId: string, promptId: string): Promise<void>;
  aiAction(
    agentId: string,
    data: {
      action: "generate" | "optimize" | "evaluate";
      content?: string;
      userGuidance?: string;
      evaluationContext?: {
        scores: Record<string, number>;
        defects: { type: string; severity: string; description: string; location?: string }[];
        suggestions: string[];
      };
    },
  ): Promise<PromptAIResult>;
}
