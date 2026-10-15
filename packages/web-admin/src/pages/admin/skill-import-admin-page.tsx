import { Navigate } from "react-router-dom";

/** Preserve old import links while opening the dialog over the skill list. */
export function SkillImportAdminPage({ replaceName }: { replaceName: string | null }) {
  const params = new URLSearchParams({ import: "1" });
  if (replaceName) params.set("replace", replaceName);
  return <Navigate replace to={`/admin/skills?${params}`} />;
}
