/** UI controls and field-level service checks share these capabilities. */
export const ADMIN_ACTION_BINDINGS = {
  "users.credits.read": { permission: "users:credits:read", page: "/admin/users/:id" },
  "users.activity.read": { permission: "users:activity:read", page: "/admin/users/:id" },
  "users.update": {
    permission: "users:update",
    page: "/admin/users/:id",
    fields: ["name", "isVerified"],
  },
  "users.assignRoles": {
    permission: "users:roles:assign",
    page: "/admin/users/:id",
    fields: ["roles"],
  },
  "users.sessions.read": {
    permission: "users:sessions:read",
    page: "/admin/users/:id",
  },
  "users.sessions.revoke": {
    permission: "users:sessions:revoke",
    page: "/admin/users/:id",
  },
  "billing.manage": {
    permission: "billing:manage",
    page: "/admin/users/:id",
    fields: ["tier"],
  },
  "rbac.manage": {
    permission: "rbac:manage",
    page: "/admin/access",
  },
  "schedules.disable": {
    permission: "schedules:manage",
    page: "/admin/schedules",
  },
  "tasks.abort": {
    permission: "tasks:abort",
    page: "/admin/tasks/:id",
  },
  "tasks.evaluate": {
    permission: "tasks:evaluate",
    page: "/admin/tasks/:id",
  },
  "evaluations.run": {
    permission: "tasks:evaluate",
    page: "/admin/evaluations",
  },
};
export type AdminActionId = keyof typeof ADMIN_ACTION_BINDINGS;
