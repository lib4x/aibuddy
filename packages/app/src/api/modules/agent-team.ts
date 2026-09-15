import type { RequestFn } from "@/api/request";
import type { AgentTeamClient } from "@/contracts/agent-team.contract";

export function createAgentTeamModule(request: RequestFn): AgentTeamClient {
  return {
    listAgentTeams: () => request("/api/agent-teams"),
    getAgentTeam: (idOrSlug) => request(`/api/agent-teams/${idOrSlug}`),
    createAgentTeam: (data) =>
      request("/api/agent-teams", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateAgentTeam: (idOrSlug, data) =>
      request(`/api/agent-teams/${idOrSlug}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    deleteAgentTeam: (idOrSlug) =>
      request(`/api/agent-teams/${idOrSlug}`, {
        method: "DELETE",
      }),
  };
}
