import { useClients } from "@aibuddy/app";

import type { AdminClient } from "../contracts/admin.contract";
import type { RbacClient } from "../contracts/rbac.contract";

// admin / rbac are host-provided EXTENSION clients on app's service bag (web only).
// app keeps those slots untyped (`unknown`) so it stays admin-agnostic and the
// dependency wall (app ↛ admin) holds; the concrete contract types live here in
// @aibuddy/web-admin, and we cast at this single boundary.

export function useAdminClient(): AdminClient {
  const admin = useClients().admin;
  if (!admin) throw new Error("AdminClient is only available on web platform");
  return admin as AdminClient;
}

export function useRbacClient(): RbacClient {
  const rbac = useClients().rbac;
  if (!rbac) throw new Error("RbacClient is only available on web platform");
  return rbac as RbacClient;
}
