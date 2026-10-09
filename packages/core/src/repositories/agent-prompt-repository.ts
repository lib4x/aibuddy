import type { AgentPrompt } from "@aibuddy/common";

export interface AgentPromptRepository {
  list(agentId: string): Promise<AgentPrompt[]>;
  get(agentId: string, promptId: string): Promise<AgentPrompt | null>;
  create(
    agentId: string,
    userId: string,
    data: {
      content: string;
      contentZh?: string;
      note?: string;
      modelId?: string | null;
      tools?: string[] | null;
      status: string;
      version: number;
    },
  ): Promise<AgentPrompt>;
  update(promptId: string, data: Record<string, unknown>): Promise<AgentPrompt>;
  publish(promptId: string): Promise<AgentPrompt>;
  activateOnAgent(agentId: string, promptId: string): Promise<void>;
  getActivePromptId(agentId: string): Promise<string | null>;
  remove(agentId: string, promptId: string): Promise<boolean>;
  nextVersion(agentId: string): Promise<number>;
}
