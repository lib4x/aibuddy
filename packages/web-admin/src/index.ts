// @aibuddy/web-admin — the web-only admin surface. Imported ONLY by apps/web, which
// registers ADMIN_MODULE and injects the admin/rbac API clients at bootstrap.
// desktop / app / core / server / bua must never import this package — that wall
// keeps admin (pages, hooks, contracts, api) physically out of the desktop bundle.
export { ADMIN_MODULE } from "./admin-module";
export { ACCESS_MODULE } from "./access-module";
export { createAdminApiClient } from "./api/admin-api";
export { useAdminClient, useRbacClient } from "./context/admin-clients";
export type { AdminClient } from "./contracts/admin.contract";
export type { RbacClient } from "./contracts/rbac.contract";
