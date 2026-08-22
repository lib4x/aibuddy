import type { AgentClient } from "@aibuddy/app";

/**
 * Desktop agent client — delegates all CRUD to the loopback HTTP module
 * (`api.agent`); only `listAllAgents` stays on IPC because its web equivalent is
 * the admin-only `/api/admin/agents`, which is not part of the shared route set.
 *
 * Create/update/delete work over the loopback because the desktop loopback grants
 * the single-user local user the admin role (see local-api-server.ts) — on a
 * single-user install the user owns their own instance.
 */
export function createAgentClient(api: AgentClient): AgentClient {
  return {
    listAgents: api.listAgents,
    getAgent: api.getAgent,
    createAgent: api.createAgent,
    updateAgent: api.updateAgent,
    deleteAgent: api.deleteAgent,
    // No shared route for "all agents" — stays on IPC.
    listAllAgents: () => window.electron.invoke("agent:list-all"),
  };
}
