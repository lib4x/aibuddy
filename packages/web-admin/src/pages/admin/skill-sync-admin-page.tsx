import { Navigate } from "react-router-dom";

/** Keep old sync links working while reconciliation lives over the list. */
export function SkillSyncAdminPage() {
  return <Navigate replace to="/admin/skills?maintenance=sync" />;
}
