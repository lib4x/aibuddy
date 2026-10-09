import type { AgentPrompt } from "@aibuddy/common";

export interface AgentPromptClient {
  listPrompts(agentId: string): Promise<AgentPrompt[]>;
  getPrompt(agentId: string, promptId: string): Promise<AgentPrompt>;
  createPrompt(
    agentId: string,
    data: {
      content: string;
      contentZh?: string;
      note?: string;
      modelId?: string | null;
      tools?: string[] | null;
      publish?: boolean;
      activate?: boolean;
    },
  ): Promise<AgentPrompt>;
  updatePrompt(
    agentId: string,
    promptId: string,
    data: { content?: string; contentZh?: string | null; score?: number | null; note?: string | null },
  ): Promise<AgentPrompt>;
  publishPrompt(agentId: string, promptId: string, data: { activate?: boolean }): Promise<AgentPrompt>;
  activatePrompt(agentId: string, promptId: string): Promise<AgentPrompt>;
  deletePrompt(agentId: string, promptId: string): Promise<void>;
}
