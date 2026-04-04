import type { RequestFn } from "@/api/request";
import type { AgentPromptService } from "@/contracts/agent-prompt.contract";

export function createAgentPromptModule(request: RequestFn): AgentPromptService {
  return {
    listPrompts: (agentId) => request(`/api/agents/${agentId}/prompts`),
    getPrompt: (agentId, promptId) => request(`/api/agents/${agentId}/prompts/${promptId}`),
    createPrompt: (agentId, data) =>
      request(`/api/agents/${agentId}/prompts`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updatePrompt: (agentId, promptId, data) =>
      request(`/api/agents/${agentId}/prompts/${promptId}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    publishPrompt: (agentId, promptId, data) =>
      request(`/api/agents/${agentId}/prompts/${promptId}/publish`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    activatePrompt: (agentId, promptId) =>
      request(`/api/agents/${agentId}/prompts/${promptId}/activate`, {
        method: "POST",
      }),
    deletePrompt: (agentId, promptId) =>
      request(`/api/agents/${agentId}/prompts/${promptId}`, {
        method: "DELETE",
      }),
    aiAction: (agentId, data) =>
      request(`/api/agents/${agentId}/prompts/ai`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
  };
}
