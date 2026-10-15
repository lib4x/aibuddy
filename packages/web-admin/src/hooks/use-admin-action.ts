import { ADMIN_ACTION_BINDINGS, type AdminActionId } from "@aibuddy/common";
import { usePermission } from "@aibuddy/app/hooks/use-auth";

/** Bind an actual UI control to the shared business capability. */
export function useAdminAction(action: AdminActionId): boolean {
  return usePermission(ADMIN_ACTION_BINDINGS[action].permission);
}
