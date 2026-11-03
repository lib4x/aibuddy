/** Page requirements are explicit and separate from group membership. */
export const ADMIN_PAGE_BINDINGS: Record<string, { permissions: string[] }> = {
  "/admin/users": {
    permissions: ["users:read"],
  },
  "/admin/users/:id": {
    permissions: ["users:read"],
  },
  "/admin/access": {
    permissions: ["rbac:read"],
  },
  "/admin/access/overview": {
    permissions: ["rbac:read"],
  },
  "/admin/access/roles": {
    permissions: ["rbac:read"],
  },
  "/admin/access/rules": {
    permissions: ["rbac:read"],
  },
  "/admin/access/people": {
    permissions: ["rbac:read"],
  },
  "/admin/access/permissions": {
    permissions: ["rbac:read"],
  },
  "/admin/access/query": {
    permissions: ["rbac:read"],
  },
  "/admin/access/changes": {
    permissions: ["rbac:read"],
  },
  "/admin/access/audit": {
    permissions: ["rbac:read"],
  },
  "/admin/orgs": {
    permissions: ["rbac:read"],
  },
  "/admin/studio": {
    permissions: ["agents:manage"],
  },
  "/admin/studio/:id": {
    permissions: ["agents:manage"],
  },
  "/admin/agents": {
    permissions: ["agents:manage"],
  },
  "/admin/agents/new": {
    permissions: ["agents:manage"],
  },
  "/admin/agents/:id": {
    permissions: ["agents:manage"],
  },
  "/admin/models": {
    permissions: ["models:manage"],
  },
  "/admin/mcp": {
    permissions: ["mcp:manage"],
  },
  "/admin/mcp/:id": {
    permissions: ["mcp:manage"],
  },
  "/admin/skills": {
    permissions: ["skills:manage"],
  },
  "/admin/skills/import": {
    permissions: ["skills:manage"],
  },
  "/admin/skills/sync": {
    permissions: ["skills:manage"],
  },
  "/admin/skills/:name": {
    permissions: ["skills:manage"],
  },
  "/admin/knowledge": {
    permissions: ["knowledge:review"],
  },
  "/admin/knowledge/:id": {
    permissions: ["knowledge:review"],
  },
  "/admin/knowledge/:id/review": {
    permissions: ["knowledge:review"],
  },
  "/admin/tiers": {
    permissions: ["billing:manage"],
  },
  "/admin/settings": {
    permissions: ["settings:manage"],
  },
  "/admin/schedules": {
    permissions: ["schedules:read"],
  },
  "/admin/tasks": {
    permissions: ["tasks:read"],
  },
  "/admin/tasks/:id": {
    permissions: ["tasks:read"],
  },
  "/admin/analytics": {
    permissions: ["analytics:read"],
  },
  "/admin/evaluations": {
    permissions: ["evaluations:read"],
  },
  "/admin/team-demo": {
    permissions: ["agents:manage"],
  },
};
export function adminPagePermissions(path: string): string[] {
  const pattern = Object.keys(ADMIN_PAGE_BINDINGS)
    .sort((a, b) => Number(a.includes(":")) - Number(b.includes(":")))
    .find((pattern) => {
      const a = pattern.split("/"),
        b = path.split("/");
      return a.length === b.length && a.every((part, i) => (part.startsWith(":") ? Boolean(b[i]) : part === b[i]));
    });
  return pattern ? ADMIN_PAGE_BINDINGS[pattern].permissions : [];
}
