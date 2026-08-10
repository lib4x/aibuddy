import type { AgentClient } from "@aibuddy/app";

export function createAgentClient(): AgentClient {
  return {
    listAgents: () => window.electron.invoke("agent:list"),
    listAllAgents: () => window.electron.invoke("agent:list-all"),
    getAgent: (idOrSlug) => window.electron.invoke("agent:get", idOrSlug),
    createAgent: (data) => window.electron.invoke("agent:create", data),
    updateAgent: (idOrSlug, data) => window.electron.invoke("agent:update", idOrSlug, data),
    deleteAgent: (idOrSlug) => window.electron.invoke("agent:delete", idOrSlug),
  };
}
