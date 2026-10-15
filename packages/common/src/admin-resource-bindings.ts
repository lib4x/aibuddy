/** Shared resource APIs keep owner access. This capability applies only to system resources. */
export const ADMIN_RESOURCE_BINDINGS = {
  agents: { path: "/api/agents" as const, permission: "agents:manage", page: "/admin/studio" },
  agentTeams: { path: "/api/agent-teams" as const, permission: "agents:manage", page: "/admin/team-demo" },
  knowledge: { path: "/api/knowledge" as const, permission: "knowledge:review", page: "/admin/knowledge" },
};
