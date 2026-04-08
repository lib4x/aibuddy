import type { AgentService } from "@zapvol/app";

export function createAgentService(): AgentService {
  return {
    listAgents: () => window.electron.invoke("agent:list"),
    getAgent: (idOrSlug) => window.electron.invoke("agent:get", idOrSlug),
    createAgent: (data) => window.electron.invoke("agent:create", data),
    updateAgent: (idOrSlug, data) => window.electron.invoke("agent:update", idOrSlug, data),
    deleteAgent: (idOrSlug) => window.electron.invoke("agent:delete", idOrSlug),
  };
}
