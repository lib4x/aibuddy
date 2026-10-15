import { ShieldCheck } from "lucide-react";
import { Navigate, useParams, useSearchParams } from "react-router-dom";

import { ADMIN_PERMISSION_CATALOG } from "@aibuddy/common";
import type { ModuleConfig } from "@aibuddy/app";
import { adminPagePermissions } from "@aibuddy/app/lib/admin-access";
import { TeamDemoPage } from "@aibuddy/app/pages/dev/team-demo-page";
import { KnowledgeDetailPage } from "@aibuddy/app/pages/knowledge/knowledge-detail-page";
import { KnowledgeReviewPage } from "@aibuddy/app/pages/knowledge/knowledge-review-page";

import { AdminSidebar } from "./layouts/admin-sidebar";
import { AuditPage } from "./pages/admin/access/audit-page";
import { ChangesPage } from "./pages/admin/access/changes-page";
import { OverviewPage } from "./pages/admin/access/overview-page";
import { RbacLayout } from "./pages/admin/access/rbac-layout";
import { RolesPage } from "./pages/admin/access/roles-page";
import { RulesPage } from "./pages/admin/access/rules-page";
import { AnalyticsPage } from "./pages/admin/analytics-page";
import { EvaluationPage } from "./pages/admin/evaluations/evaluation-page";
import { KnowledgeAdminPage } from "./pages/admin/knowledge-admin-page";
import { McpAdminPage } from "./pages/admin/mcp-admin-page";
import { McpEditorPage } from "./pages/admin/mcp-editor-page";
import { ModelsPage } from "./pages/admin/models-page";
import { MonitoringPage } from "./pages/admin/monitoring-page";
import { AdminSchedulesPage } from "./pages/admin/schedules-page";
import { SettingsPage } from "./pages/admin/settings-page";
import { SkillDetailAdminPage } from "./pages/admin/skill-detail-admin-page";
import { SkillImportAdminPage } from "./pages/admin/skill-import-admin-page";
import { SkillSyncAdminPage } from "./pages/admin/skill-sync-admin-page";
import { SkillsAdminPage } from "./pages/admin/skills-admin-page";
import { StudioEditorPage } from "./pages/admin/studio/studio-editor-page";
import { StudioPage } from "./pages/admin/studio/studio-page";
import { AdminTaskDetailPage } from "./pages/admin/task-detail-page";
import { AdminTasksPage } from "./pages/admin/tasks-page";
import { TiersPage } from "./pages/admin/tiers-page";
import { UserEditPage } from "./pages/admin/user-edit-page";
import { UsersPage } from "./pages/admin/users-page";

// Route wrappers that pull `:id` from the URL — kept here (not in the pages) so the
// page components stay prop-driven and testable.
function McpEditorRoute() {
  const { id } = useParams<{ id: string }>();
  return id ? <McpEditorPage id={id} /> : null;
}

function UserEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <UserEditPage id={id} />;
}

// Redirect /admin/agents/:id → /admin/studio/:id so any saved links still resolve.
function AgentToStudioRedirect() {
  const { id } = useParams<{ id: string }>();
  if (!id) return <Navigate to="/admin/studio" replace />;
  return <Navigate to={`/admin/studio/${id}`} replace />;
}

function StudioEditorRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <StudioEditorPage id={id} />;
}

function AdminTaskDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <AdminTaskDetailPage id={id} />;
}

function AdminKnowledgeDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <KnowledgeDetailPage id={id} variant="admin" />;
}

function AdminKnowledgeReviewRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <KnowledgeReviewPage id={id} />;
}

function SkillDetailRoute() {
  const { name } = useParams<{ name: string }>();
  if (!name) return null;
  return <SkillDetailAdminPage name={name} />;
}

// `?replace=<name>` ⇒ new-version upload of an existing skill; absent ⇒ new import.
function SkillImportRoute() {
  const [params] = useSearchParams();
  return <SkillImportAdminPage replaceName={params.get("replace")} />;
}

/**
 * The admin surface as a self-contained route module. `apps/web` registers this
 * via `registerModules([ADMIN_MODULE])` at bootstrap; desktop never imports this
 * package, so admin is neither routed nor bundled there.
 */
export const ADMIN_MODULE: ModuleConfig = {
  id: "admin",
  label: "Admin",
  icon: ShieldCheck,
  href: "/admin/users",
  pathPrefixes: ["/admin"],
  position: "bottom",
  platform: "web",
  // Admin's only nav entry is the avatar menu (see NavUserMenu), never the left
  // rail — so it stays out of the main nav.
  hideFromNav: true,
  // Built-in admin always retains access. Delegated roles require registered
  // capabilities; each page applies its explicit rule below.
  access: {
    permissions: ADMIN_PERMISSION_CATALOG.flatMap((group) => group.permissions.map((permission) => permission.key)),
  },
  Sidebar: AdminSidebar,
  routes: [
    { path: "/admin/users", element: <UsersPage /> },
    { path: "/admin/users/:id", element: <UserEditRoute /> },
    { path: "/admin/access", element: <Navigate to="/admin/access/overview" replace /> },
    { path: "/admin/access/overview", element: <RbacLayout><OverviewPage /></RbacLayout> },
    { path: "/admin/access/roles", element: <RbacLayout><RolesPage /></RbacLayout> },
    { path: "/admin/access/rules", element: <RbacLayout><RulesPage /></RbacLayout> },
    { path: "/admin/access/changes", element: <RbacLayout><ChangesPage /></RbacLayout> },
    { path: "/admin/access/audit", element: <RbacLayout><AuditPage /></RbacLayout> },
    { path: "/admin/studio", element: <StudioPage /> },
    { path: "/admin/studio/:id", element: <StudioEditorRoute /> },
    { path: "/admin/agents", element: <Navigate to="/admin/studio" replace /> },
    { path: "/admin/agents/new", element: <Navigate to="/admin/studio/new" replace /> },
    { path: "/admin/agents/:id", element: <AgentToStudioRedirect /> },
    { path: "/admin/models", element: <ModelsPage /> },
    { path: "/admin/mcp", element: <McpAdminPage /> },
    { path: "/admin/mcp/:id", element: <McpEditorRoute /> },
    { path: "/admin/skills", element: <SkillsAdminPage /> },
    { path: "/admin/skills/import", element: <SkillImportRoute /> },
    { path: "/admin/skills/sync", element: <SkillSyncAdminPage /> },
    { path: "/admin/skills/:name", element: <SkillDetailRoute /> },
    { path: "/admin/knowledge", element: <KnowledgeAdminPage /> },
    { path: "/admin/knowledge/:id", element: <AdminKnowledgeDetailRoute /> },
    { path: "/admin/knowledge/:id/review", element: <AdminKnowledgeReviewRoute /> },
    { path: "/admin/tiers", element: <TiersPage /> },
    { path: "/admin/settings", element: <SettingsPage /> },
    { path: "/admin/schedules", element: <AdminSchedulesPage /> },
    { path: "/admin/tasks", element: <AdminTasksPage /> },
    { path: "/admin/tasks/:id", element: <AdminTaskDetailRoute /> },
    { path: "/admin/analytics", element: <AnalyticsPage /> },
    { path: "/admin/evaluations", element: <EvaluationPage /> },
    { path: "/admin/monitoring", element: <MonitoringPage /> },
    { path: "/admin/team-demo", element: <TeamDemoPage /> },
  ].map((route) => ({ ...route, access: { permissions: adminPagePermissions(route.path) } })),
};
