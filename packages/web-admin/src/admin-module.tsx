import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useParams, useSearchParams } from "react-router-dom";

import type { ModuleConfig } from "@aibuddy/app";
import { TeamDemoPage } from "@aibuddy/app/pages/dev/team-demo-page";
import { ExpertEditorPage } from "@aibuddy/app/pages/experts/expert-editor-page";
import { KnowledgeDetailPage } from "@aibuddy/app/pages/knowledge/knowledge-detail-page";
import { KnowledgeReviewPage } from "@aibuddy/app/pages/knowledge/knowledge-review-page";

import { AdminSidebar } from "./layouts/admin-sidebar";
import { AccessPage } from "./pages/admin/access/access-page";
import { AgentsPage } from "./pages/admin/agents-page";
import { StudioPage } from "./pages/admin/studio/studio-page";
import { StudioEditorPage } from "./pages/admin/studio/studio-editor-page";
import { AnalyticsPage } from "./pages/admin/analytics-page";
import { EvaluationPage } from "./pages/admin/evaluations/evaluation-page";
import { KnowledgeAdminPage } from "./pages/admin/knowledge-admin-page";
import { McpAdminPage } from "./pages/admin/mcp-admin-page";
import { ModelsPage } from "./pages/admin/models-page";
import { MonitoringPage } from "./pages/admin/monitoring-page";
import { AdminSchedulesPage } from "./pages/admin/schedules-page";
import { SettingsPage } from "./pages/admin/settings-page";
import { SkillDetailAdminPage } from "./pages/admin/skill-detail-admin-page";
import { SkillImportAdminPage } from "./pages/admin/skill-import-admin-page";
import { SkillSyncAdminPage } from "./pages/admin/skill-sync-admin-page";
import { SkillsAdminPage } from "./pages/admin/skills-admin-page";
import { AdminTaskDetailPage } from "./pages/admin/task-detail-page";
import { AdminTasksPage } from "./pages/admin/tasks-page";
import { TiersPage } from "./pages/admin/tiers-page";
import { UserEditPage } from "./pages/admin/user-edit-page";
import { UsersPage } from "./pages/admin/users-page";

// Route wrappers that pull `:id` from the URL — kept here (not in the pages) so the
// page components stay prop-driven and testable.
function UserEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <UserEditPage id={id} />;
}

// Admin create AND edit both reuse the shared ExpertEditorPage — one wizard for
// experts everywhere (user surface + admin). Admin creates system experts; the
// server decides ownership by role.
function AgentCreateRoute() {
  const { t } = useTranslation("admin");
  return <ExpertEditorPage returnTo={{ href: "/admin/agents", label: t("sidebar.agents") }} />;
}

function AgentEditRoute() {
  const { t } = useTranslation("admin");
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <ExpertEditorPage id={id} returnTo={{ href: "/admin/agents", label: t("sidebar.agents") }} />;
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
  // Gates the whole admin surface: the (menu) entry is hidden for non-admins and
  // direct navigation to any /admin/* route renders 403. Mirrors the server,
  // which guards every /api/admin/* endpoint with `h({ auth: ["admin"] })`.
  access: { roles: ["admin"] },
  Sidebar: AdminSidebar,
  routes: [
    { path: "/admin/users", element: <UsersPage /> },
    { path: "/admin/users/:id", element: <UserEditRoute /> },
    { path: "/admin/access", element: <AccessPage /> },
    { path: "/admin/studio", element: <StudioPage /> },
    { path: "/admin/studio/:id", element: <StudioEditorRoute /> },
    { path: "/admin/agents", element: <AgentsPage /> },
    { path: "/admin/agents/new", element: <AgentCreateRoute /> },
    { path: "/admin/agents/:id", element: <AgentEditRoute /> },
    { path: "/admin/models", element: <ModelsPage /> },
    { path: "/admin/mcp", element: <McpAdminPage /> },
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
  ],
};
