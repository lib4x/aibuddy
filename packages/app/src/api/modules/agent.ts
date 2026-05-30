import type { RequestFn } from "@/api/request";
import type { AgentClient } from "@/contracts/agent.contract";

export function createAgentModule(request: RequestFn): AgentClient {
  return {
    listAgents: () => request("/api/agents"),
    listAllAgents: () => request("/api/admin/agents"),
    getAgent: (idOrSlug) => request(`/api/agents/${idOrSlug}`),
    createAgent: (data) =>
      request("/api/agents", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateAgent: (idOrSlug, data) =>
      request(`/api/agents/${idOrSlug}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    deleteAgent: (idOrSlug) =>
      request(`/api/agents/${idOrSlug}`, {
        method: "DELETE",
      }),
  };
}
