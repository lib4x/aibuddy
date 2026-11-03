/** Actual admin route registration and authorization consume these bindings. Paths are relative to /api/admin. */
export const ADMIN_API_BINDINGS = {
  "GET /rbac/directory": { method: "GET", path: "/rbac/directory" as const, permissions: ["rbac:read"] },
  "POST /rbac/rules/preview": { method: "POST", path: "/rbac/rules/preview" as const, permissions: ["rbac:read"] },
  "POST /rbac/memberships": { method: "POST", path: "/rbac/memberships" as const, permissions: ["rbac:manage"] },
  "GET /rbac/assignable-roles": {
    method: "GET",
    path: "/rbac/assignable-roles" as const,
    permissions: ["rbac:options:read"],
  },
  "GET /users": {
    method: "GET",
    path: "/users" as const,
    permissions: ["users:read"],
  },
  "POST /users": {
    method: "POST",
    path: "/users" as const,
    permissions: [],
    roles: ["admin"],
  },
  "GET /users/:id": {
    method: "GET",
    path: "/users/:id" as const,
    permissions: ["users:read"],
  },
  "PATCH /users/:id": {
    method: "PATCH",
    path: "/users/:id" as const,
    permissions: ["users:update", "users:roles:assign", "billing:manage"],
  },
  "GET /users/:id/sessions": {
    method: "GET",
    path: "/users/:id/sessions" as const,
    permissions: ["users:sessions:read"],
  },
  "DELETE /users/:id/sessions": {
    method: "DELETE",
    path: "/users/:id/sessions" as const,
    permissions: ["users:sessions:revoke"],
  },
  "DELETE /users/:id/sessions/:sessionId": {
    method: "DELETE",
    path: "/users/:id/sessions/:sessionId" as const,
    permissions: ["users:sessions:revoke"],
  },
  "GET /users/:id/credits": {
    method: "GET",
    path: "/users/:id/credits" as const,
    permissions: ["users:credits:read"],
  },
  "POST /users/:id/credits": {
    method: "POST",
    path: "/users/:id/credits" as const,
    permissions: ["billing:manage"],
  },
  "GET /users/:id/activity-summary": {
    method: "GET",
    path: "/users/:id/activity-summary" as const,
    permissions: ["users:activity:read"],
  },
  "GET /agents": {
    method: "GET",
    path: "/agents" as const,
    permissions: ["agents:manage"],
  },
  "GET /models": {
    method: "GET",
    path: "/models" as const,
    permissions: ["models:manage"],
  },
  "GET /models/lookup": {
    method: "GET",
    path: "/models/lookup" as const,
    permissions: ["models:manage"],
  },
  "POST /models": {
    method: "POST",
    path: "/models" as const,
    permissions: ["models:manage"],
  },
  "PATCH /models/:id": {
    method: "PATCH",
    path: "/models/:id" as const,
    permissions: ["models:manage"],
  },
  "DELETE /models/:id": {
    method: "DELETE",
    path: "/models/:id" as const,
    permissions: ["models:manage"],
  },
  "GET /tier-configs": {
    method: "GET",
    path: "/tier-configs" as const,
    permissions: ["billing:manage"],
  },
  "PATCH /tier-configs/:tier": {
    method: "PATCH",
    path: "/tier-configs/:tier" as const,
    permissions: ["billing:manage"],
  },
  "GET /invitation-codes": {
    method: "GET",
    path: "/invitation-codes" as const,
    permissions: ["billing:manage"],
  },
  "POST /invitation-codes": {
    method: "POST",
    path: "/invitation-codes" as const,
    permissions: ["billing:manage"],
  },
  "PATCH /invitation-codes/:id": {
    method: "PATCH",
    path: "/invitation-codes/:id" as const,
    permissions: ["billing:manage"],
  },
  "POST /credits": {
    method: "POST",
    path: "/credits" as const,
    permissions: ["billing:manage"],
  },
  "PATCH /subscriptions": {
    method: "PATCH",
    path: "/subscriptions" as const,
    permissions: ["billing:manage"],
  },
  "GET /mcp-servers": {
    method: "GET",
    path: "/mcp-servers" as const,
    permissions: ["mcp:manage"],
  },
  "POST /mcp-servers/test": {
    method: "POST",
    path: "/mcp-servers/test" as const,
    permissions: ["mcp:manage"],
  },
  "POST /mcp-servers": {
    method: "POST",
    path: "/mcp-servers" as const,
    permissions: ["mcp:manage"],
  },
  "PATCH /mcp-servers/:id": {
    method: "PATCH",
    path: "/mcp-servers/:id" as const,
    permissions: ["mcp:manage"],
  },
  "GET /skills": {
    method: "GET",
    path: "/skills" as const,
    permissions: ["skills:manage"],
  },
  "GET /skills/sync": {
    method: "GET",
    path: "/skills/sync" as const,
    permissions: ["skills:manage"],
  },
  "POST /skills/sync/align": {
    method: "POST",
    path: "/skills/sync/align" as const,
    permissions: ["skills:manage"],
  },
  "GET /skills/:name": {
    method: "GET",
    path: "/skills/:name" as const,
    permissions: ["skills:manage"],
  },
  "GET /skills/:name/file": {
    method: "GET",
    path: "/skills/:name/file" as const,
    permissions: ["skills:manage"],
  },
  "POST /skills/upload": {
    method: "POST",
    path: "/skills/upload" as const,
    permissions: ["skills:manage"],
  },
  "DELETE /skills/:name": {
    method: "DELETE",
    path: "/skills/:name" as const,
    permissions: ["skills:manage"],
  },
  "PATCH /skills/:name": {
    method: "PATCH",
    path: "/skills/:name" as const,
    permissions: ["skills:manage"],
  },
  "PATCH /skills/:name/cover": {
    method: "PATCH",
    path: "/skills/:name/cover" as const,
    permissions: ["skills:manage"],
  },
  "DELETE /skills/:name/cover": {
    method: "DELETE",
    path: "/skills/:name/cover" as const,
    permissions: ["skills:manage"],
  },
  "PATCH /skills/:name/meta": {
    method: "PATCH",
    path: "/skills/:name/meta" as const,
    permissions: ["skills:manage"],
  },
  "POST /skills/refresh-cache": {
    method: "POST",
    path: "/skills/refresh-cache" as const,
    permissions: ["skills:manage"],
  },
  "GET /schedules": {
    method: "GET",
    path: "/schedules" as const,
    permissions: ["schedules:read"],
  },
  "GET /schedules/stats": {
    method: "GET",
    path: "/schedules/stats" as const,
    permissions: ["schedules:read"],
  },
  "GET /schedules/runs-by-day": {
    method: "GET",
    path: "/schedules/runs-by-day" as const,
    permissions: ["schedules:read"],
  },
  "POST /schedules/:id/force-disable": {
    method: "POST",
    path: "/schedules/:id/force-disable" as const,
    permissions: ["schedules:manage"],
  },
  "GET /tasks": {
    method: "GET",
    path: "/tasks" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/stats": {
    method: "GET",
    path: "/tasks/stats" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/usage-overview": { method: "GET", path: "/tasks/usage-overview" as const, permissions: ["tasks:read"] },
  "GET /tasks/runs-by-day": {
    method: "GET",
    path: "/tasks/runs-by-day" as const,
    permissions: ["tasks:read"],
  },
  "GET /analytics/summary": {
    method: "GET",
    path: "/analytics/summary" as const,
    permissions: ["analytics:read"],
  },
  "GET /analytics/token-trend": {
    method: "GET",
    path: "/analytics/token-trend" as const,
    permissions: ["analytics:read"],
  },
  "GET /analytics/model-distribution": {
    method: "GET",
    path: "/analytics/model-distribution" as const,
    permissions: ["analytics:read"],
  },
  "GET /analytics/top-users": {
    method: "GET",
    path: "/analytics/top-users" as const,
    permissions: ["analytics:read"],
  },
  "GET /analytics/daily-trend": {
    method: "GET",
    path: "/analytics/daily-trend" as const,
    permissions: ["analytics:read"],
  },
  "GET /analytics/agent-usage": {
    method: "GET",
    path: "/analytics/agent-usage" as const,
    permissions: ["analytics:read"],
  },
  "GET /evaluations/overview": {
    method: "GET",
    path: "/evaluations/overview" as const,
    permissions: ["evaluations:read"],
  },
  "GET /evaluations/tasks": {
    method: "GET",
    path: "/evaluations/tasks" as const,
    permissions: ["evaluations:read"],
  },
  "GET /evaluations/tasks/by-version": {
    method: "GET",
    path: "/evaluations/tasks/by-version" as const,
    permissions: ["evaluations:read"],
  },
  "GET /tasks/:id": {
    method: "GET",
    path: "/tasks/:id" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/:id/steps": {
    method: "GET",
    path: "/tasks/:id/steps" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/:id/subagents": {
    method: "GET",
    path: "/tasks/:id/subagents" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/:id/loadout": {
    method: "GET",
    path: "/tasks/:id/loadout" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/:id/context": {
    method: "GET",
    path: "/tasks/:id/context" as const,
    permissions: ["tasks:read"],
  },
  "POST /tasks/:id/context/evaluate": {
    method: "POST",
    path: "/tasks/:id/context/evaluate" as const,
    permissions: ["tasks:evaluate"],
  },
  "POST /tasks/:id/judge": {
    method: "POST",
    path: "/tasks/:id/judge" as const,
    permissions: ["tasks:evaluate"],
  },
  "GET /tasks/:id/evaluation-evidence": {
    method: "GET",
    path: "/tasks/:id/evaluation-evidence" as const,
    permissions: ["tasks:read"],
  },
  "GET /tasks/:id/run-eval": {
    method: "GET",
    path: "/tasks/:id/run-eval" as const,
    permissions: ["tasks:read"],
  },
  "POST /tasks/:id/run-eval": {
    method: "POST",
    path: "/tasks/:id/run-eval" as const,
    permissions: ["tasks:evaluate"],
  },
  "POST /tasks/:id/benchmark": {
    method: "POST",
    path: "/tasks/:id/benchmark" as const,
    permissions: ["tasks:evaluate"],
  },
  "POST /tasks/judge-batch": {
    method: "POST",
    path: "/tasks/judge-batch" as const,
    permissions: ["tasks:evaluate"],
  },
  "POST /tasks/:id/force-abort": {
    method: "POST",
    path: "/tasks/:id/force-abort" as const,
    permissions: ["tasks:abort"],
  },
  // ── overview / matrix / check / orgs-tree (Phase B) ──
  "GET /rbac/summary": {
    method: "GET",
    path: "/rbac/summary" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/users/:userId/access": {
    method: "GET",
    path: "/rbac/users/:userId/access" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/matrix": {
    method: "GET",
    path: "/rbac/matrix" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/check": {
    method: "GET",
    path: "/rbac/check" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/orgs/tree": {
    method: "GET",
    path: "/rbac/orgs/tree" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/change-requests/:id/preview": {
    method: "GET",
    path: "/rbac/change-requests/:id/preview" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/permission-groups": {
    method: "GET",
    path: "/rbac/permission-groups" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/permission-groups": {
    retired: true,
    method: "POST",
    path: "/rbac/permission-groups" as const,
    permissions: ["rbac:manage"],
  },
  "PATCH /rbac/permission-groups/:id": {
    retired: true,
    method: "PATCH",
    path: "/rbac/permission-groups/:id" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/permission-groups/:id": {
    retired: true,
    method: "DELETE",
    path: "/rbac/permission-groups/:id" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/permissions": {
    retired: true,
    method: "POST",
    path: "/rbac/permissions" as const,
    permissions: ["rbac:manage"],
  },
  "PATCH /rbac/permissions/:key": {
    retired: true,
    method: "PATCH",
    path: "/rbac/permissions/:key" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/permissions/:key": {
    retired: true,
    method: "DELETE",
    path: "/rbac/permissions/:key" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/roles": {
    method: "GET",
    path: "/rbac/roles" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/roles": {
    method: "POST",
    path: "/rbac/roles" as const,
    permissions: ["rbac:manage"],
  },
  "PATCH /rbac/roles/:id": {
    method: "PATCH",
    path: "/rbac/roles/:id" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/roles/:id": {
    method: "DELETE",
    path: "/rbac/roles/:id" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/users/:userId/roles": {
    method: "GET",
    path: "/rbac/users/:userId/roles" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/users/:userId/roles": {
    method: "POST",
    path: "/rbac/users/:userId/roles" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/users/:userId/roles/:roleId": {
    method: "DELETE",
    path: "/rbac/users/:userId/roles/:roleId" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/users/:userId/roles/:roleId/review": {
    method: "POST",
    path: "/rbac/users/:userId/roles/:roleId/review" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/orgs": {
    method: "GET",
    path: "/rbac/orgs" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/orgs": {
    method: "POST",
    path: "/rbac/orgs" as const,
    permissions: ["rbac:manage"],
  },
  "PATCH /rbac/orgs/:id": {
    method: "PATCH",
    path: "/rbac/orgs/:id" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/orgs/:id": {
    method: "DELETE",
    path: "/rbac/orgs/:id" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/orgs/:id/members": {
    method: "GET",
    path: "/rbac/orgs/:id/members" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/orgs/:id/members": {
    method: "POST",
    path: "/rbac/orgs/:id/members" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/orgs/:id/members/:userId": {
    method: "DELETE",
    path: "/rbac/orgs/:id/members/:userId" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/rules": {
    method: "GET",
    path: "/rbac/rules" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/rules": {
    method: "POST",
    path: "/rbac/rules" as const,
    permissions: ["rbac:manage"],
  },
  "PATCH /rbac/rules/:id": {
    method: "PATCH",
    path: "/rbac/rules/:id" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/rules/:id": {
    method: "DELETE",
    path: "/rbac/rules/:id" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/audit-log": {
    method: "GET",
    path: "/rbac/audit-log" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/hr-sync/join": {
    method: "POST",
    path: "/rbac/hr-sync/join" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/hr-sync/move": {
    method: "POST",
    path: "/rbac/hr-sync/move" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/hr-sync/disable": {
    method: "POST",
    path: "/rbac/hr-sync/disable" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/draft": {
    method: "GET",
    path: "/rbac/draft" as const,
    permissions: ["rbac:manage"],
  },
  "PUT /rbac/draft": {
    method: "PUT",
    path: "/rbac/draft" as const,
    permissions: ["rbac:manage"],
  },
  "DELETE /rbac/draft": {
    method: "DELETE",
    path: "/rbac/draft" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/draft/submit": {
    method: "POST",
    path: "/rbac/draft/submit" as const,
    permissions: ["rbac:manage"],
  },
  "GET /rbac/change-requests": {
    method: "GET",
    path: "/rbac/change-requests" as const,
    permissions: ["rbac:read"],
  },
  "GET /rbac/change-requests/:id": {
    method: "GET",
    path: "/rbac/change-requests/:id" as const,
    permissions: ["rbac:read"],
  },
  "POST /rbac/change-requests/:id/approve": {
    method: "POST",
    path: "/rbac/change-requests/:id/approve" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/change-requests/:id/reject": {
    method: "POST",
    path: "/rbac/change-requests/:id/reject" as const,
    permissions: ["rbac:manage"],
  },
  "POST /rbac/change-requests/:id/withdraw": {
    method: "POST",
    path: "/rbac/change-requests/:id/withdraw" as const,
    permissions: ["rbac:manage"],
  },
  "GET /settings": {
    method: "GET",
    path: "/settings" as const,
    permissions: ["settings:manage"],
  },
  "PATCH /settings": {
    method: "PATCH",
    path: "/settings" as const,
    permissions: ["settings:manage"],
  },
  "GET /studio/:agentId": {
    method: "GET",
    path: "/studio/:agentId" as const,
    permissions: ["agents:manage"],
  },
  "PATCH /studio/:agentId": {
    method: "PATCH",
    path: "/studio/:agentId" as const,
    permissions: ["agents:manage"],
  },
  "POST /studio/:agentId/preview": {
    method: "POST",
    path: "/studio/:agentId/preview" as const,
    permissions: ["agents:manage"],
  },
  "POST /studio/:agentId/review": {
    method: "POST",
    path: "/studio/:agentId/review" as const,
    permissions: ["agents:manage"],
  },
  "POST /studio/:agentId/publish": {
    method: "POST",
    path: "/studio/:agentId/publish" as const,
    permissions: ["agents:manage"],
  },
};
export type AdminApiBindingId = keyof typeof ADMIN_API_BINDINGS;
