import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  Bell,
  Box,
  Cable,
  CalendarDays,
  CreditCard,
  Globe,
  LayoutDashboard,
  Library,
  ListTodo,
  PackageCheck,
  Palette,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserKey,
  Users,
} from "lucide-react";
import { useParams } from "react-router-dom";

import type { Platform } from "@zapvol/common";

import { AgentEditPage } from "@/pages/admin/agent-edit-page";
import { AgentsPage } from "@/pages/admin/agents-page";
import { KnowledgeAdminPage } from "@/pages/admin/knowledge-admin-page";
import { McpAdminPage } from "@/pages/admin/mcp-admin-page";
import { ModelsPage } from "@/pages/admin/models-page";
import { MonitoringPage } from "@/pages/admin/monitoring-page";
import { ReportsPage } from "@/pages/admin/reports-page";
import { AdminSchedulesPage } from "@/pages/admin/schedules-page";
import { SkillsAdminPage } from "@/pages/admin/skills-admin-page";
import { TableCoursesPage } from "@/pages/admin/table-courses-page";
import { TableUsersPage } from "@/pages/admin/table-users-page";
import { AdminTaskDetailPage } from "@/pages/admin/task-detail-page";
import { AdminTasksPage } from "@/pages/admin/tasks-page";
import { TiersPage } from "@/pages/admin/tiers-page";
import { UserEditPage } from "@/pages/admin/user-edit-page";
import { UsersPage } from "@/pages/admin/users-page";
import { AnalyticsDashboard } from "@/pages/analytics/analytics-dashboard";
import { RealtimePage } from "@/pages/analytics/realtime/realtime-page";
import { CalendarPage } from "@/pages/calendar/calendar-page";
import { ChatDetailPage } from "@/pages/chat/chat-detail-page";
import { ChatLandingPage } from "@/pages/chat/chat-landing-page";
import { DeliverablesPage } from "@/pages/deliverables/deliverables-page";
import { TeamDemoPage } from "@/pages/dev/team-demo-page";
import { KanbanPage } from "@/pages/kanban/kanban-page";
import { KnowledgeDetailPage } from "@/pages/knowledge/knowledge-detail-page";
import { KnowledgeListPage } from "@/pages/knowledge/knowledge-list-page";
import { ScheduleCalendarPage } from "@/pages/schedule/schedule-calendar-page";
import { ScheduleDetailPage } from "@/pages/schedule/schedule-detail-page";
import { ScheduleEditPage } from "@/pages/schedule/schedule-edit-page";
import { ScheduleListPage } from "@/pages/schedule/schedule-list-page";
import { AppearancePage } from "@/pages/settings/appearance-page";
import { BillingPage } from "@/pages/settings/billing-page";
import { BrowserExtensionPage } from "@/pages/settings/browser-extension-page";
import { GeneralPage } from "@/pages/settings/general-page";
import { NotificationsPage } from "@/pages/settings/notifications-page";
import { PreferencesPage } from "@/pages/settings/preferences-page";
import { AllTasksPage } from "@/pages/task/all-tasks-page";
import { TaskDetailPage } from "@/pages/task/task-detail-page";
import { TaskNewPage } from "@/pages/task/task-new-page";
import { ApiKeysPage } from "@/pages/toolkit/api-keys-page";
import { McpPage } from "@/pages/toolkit/mcp-page";
import { SkillsPage } from "@/pages/toolkit/skills-page";

// ============================================================================
// Types
// ============================================================================

export type NavModule = "ai" | "chats" | "kanban" | "calendar" | "analytics" | "deliverables" | "admin" | "settings";

export interface RouteEntry {
  path: string;
  element: ReactNode;
  /** 支持的平台，默认 "both" */
  platform?: Platform;
  /** Sidebar metadata (if this route should appear in a sidebar menu) */
  sidebar?: {
    id: string;
    icon: LucideIcon;
    i18nKey: string;
  };
}

export interface ModuleConfig {
  id: NavModule;
  label: string;
  icon: LucideIcon;
  /** 导航默认跳转路径 */
  href: string;
  /** 路径前缀，用于判断当前模块是否激活 */
  pathPrefixes: string[];
  position: "top" | "bottom";
  /** 支持的平台，默认 "both" */
  platform?: Platform;
  /** 路由保留但不在主导航渲染（入口由头像菜单等处提供） */
  hideFromNav?: boolean;
  /** 该模块下所有路由 */
  routes: RouteEntry[];
}

// ============================================================================
// Route wrappers
// ============================================================================

function TaskDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <TaskDetailPage id={id} />;
}

function ChatDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <ChatDetailPage id={id} />;
}

function AgentEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <AgentEditPage id={id} />;
}

function UserEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <UserEditPage id={id} />;
}

function AdminTaskDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <AdminTaskDetailPage id={id} />;
}

function KnowledgeDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <KnowledgeDetailPage id={id} />;
}

function AdminKnowledgeDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <KnowledgeDetailPage id={id} variant="admin" />;
}

// ============================================================================
// 模块配置 — 单一数据源
// ============================================================================

export const MODULE_CONFIG: ModuleConfig[] = [
  {
    id: "ai",
    label: "Tasks",
    icon: ListTodo,
    href: "/tasks",
    pathPrefixes: ["/tasks", "/schedules"],
    position: "top",
    routes: [
      { path: "/tasks", element: <TaskNewPage /> },
      { path: "/tasks/all", element: <AllTasksPage /> },
      { path: "/tasks/:id", element: <TaskDetailRoute /> },
      { path: "/schedules", element: <ScheduleListPage /> },
      { path: "/schedules/calendar", element: <ScheduleCalendarPage /> },
      { path: "/schedules/new", element: <ScheduleEditPage /> },
      { path: "/schedules/:id", element: <ScheduleDetailPage /> },
      { path: "/schedules/:id/edit", element: <ScheduleEditPage /> },
    ],
  },
  {
    id: "chats",
    label: "Chats",
    icon: Users,
    href: "/chats",
    pathPrefixes: ["/chats"],
    position: "top",
    routes: [
      { path: "/chats", element: <ChatLandingPage /> },
      { path: "/chats/:id", element: <ChatDetailRoute /> },
    ],
  },
  {
    id: "kanban",
    label: "Kanban",
    icon: LayoutDashboard,
    href: "/kanban",
    pathPrefixes: ["/kanban"],
    position: "top",
    routes: [{ path: "/kanban", element: <KanbanPage /> }],
  },
  {
    id: "calendar",
    label: "Calendar",
    icon: CalendarDays,
    href: "/calendar",
    pathPrefixes: ["/calendar"],
    position: "top",
    routes: [{ path: "/calendar", element: <CalendarPage /> }],
  },
  {
    id: "deliverables",
    label: "Deliverables",
    icon: PackageCheck,
    href: "/deliverables",
    pathPrefixes: ["/deliverables"],
    position: "top",
    routes: [{ path: "/deliverables", element: <DeliverablesPage /> }],
  },
  {
    id: "analytics",
    label: "Analytics",
    icon: BarChart3,
    href: "/analytics",
    pathPrefixes: ["/analytics"],
    position: "top",
    platform: "web",
    // Relocated into the Admin section menu — an operator/ops view, not a
    // day-to-day user nav item.
    hideFromNav: true,
    routes: [
      { path: "/analytics", element: <AnalyticsDashboard /> },
      { path: "/analytics/realtime", element: <RealtimePage /> },
    ],
  },
  {
    id: "admin",
    label: "Admin",
    icon: ShieldCheck,
    href: "/admin/users",
    pathPrefixes: ["/admin"],
    position: "bottom",
    platform: "web",
    routes: [
      { path: "/admin/users", element: <UsersPage /> },
      { path: "/admin/users/:id", element: <UserEditRoute /> },
      { path: "/admin/agents", element: <AgentsPage /> },
      { path: "/admin/agents/:id", element: <AgentEditRoute /> },
      { path: "/admin/models", element: <ModelsPage /> },
      { path: "/admin/mcp", element: <McpAdminPage /> },
      { path: "/admin/skills", element: <SkillsAdminPage /> },
      { path: "/admin/knowledge", element: <KnowledgeAdminPage /> },
      { path: "/admin/knowledge/:id", element: <AdminKnowledgeDetailRoute /> },
      { path: "/admin/tiers", element: <TiersPage /> },
      { path: "/admin/schedules", element: <AdminSchedulesPage /> },
      { path: "/admin/tasks", element: <AdminTasksPage /> },
      { path: "/admin/tasks/:id", element: <AdminTaskDetailRoute /> },
      { path: "/admin/reports", element: <ReportsPage /> },
      { path: "/admin/monitoring", element: <MonitoringPage /> },
      { path: "/admin/table-users", element: <TableUsersPage /> },
      { path: "/admin/table-courses", element: <TableCoursesPage /> },
      { path: "/admin/team-demo", element: <TeamDemoPage /> },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: SlidersHorizontal,
    href: "/settings",
    pathPrefixes: ["/settings"],
    position: "bottom",
    hideFromNav: true,
    routes: [
      {
        path: "/settings",
        element: <GeneralPage />,
        sidebar: { id: "general", icon: Settings, i18nKey: "sidebar.general" },
      },
      {
        path: "/settings/preferences",
        element: <PreferencesPage />,
        sidebar: { id: "preferences", icon: Sparkles, i18nKey: "sidebar.preferences" },
      },
      {
        path: "/settings/appearance",
        element: <AppearancePage />,
        sidebar: { id: "appearance", icon: Palette, i18nKey: "sidebar.appearance" },
      },
      {
        path: "/settings/notifications",
        element: <NotificationsPage />,
        sidebar: { id: "notifications", icon: Bell, i18nKey: "sidebar.notifications" },
      },
      {
        path: "/settings/skills",
        element: <SkillsPage />,
        sidebar: { id: "skills", icon: Box, i18nKey: "sidebar.skills" },
      },
      // Knowledge base — a reference asset you equip the agent with, sibling to Skills.
      // Web-only until the desktop SQLite knowledge repository lands.
      {
        path: "/settings/knowledge",
        element: <KnowledgeListPage />,
        platform: "web",
        sidebar: { id: "knowledge", icon: Library, i18nKey: "sidebar.knowledge" },
      },
      { path: "/settings/knowledge/:id", element: <KnowledgeDetailRoute />, platform: "web" },
      {
        path: "/settings/api-keys",
        element: <ApiKeysPage />,
        sidebar: { id: "apiKeys", icon: UserKey, i18nKey: "sidebar.apiKeys" },
      },
      {
        path: "/settings/mcp",
        element: <McpPage />,
        sidebar: { id: "mcp", icon: Cable, i18nKey: "sidebar.mcp" },
      },
      {
        path: "/settings/browser-extension",
        element: <BrowserExtensionPage />,
        sidebar: { id: "browserExtension", icon: Globe, i18nKey: "sidebar.browserExtension" },
      },
      {
        path: "/settings/billing",
        element: <BillingPage />,
        sidebar: { id: "billing", icon: CreditCard, i18nKey: "sidebar.billing" },
      },
    ],
  },
];

// ============================================================================
// 工具函数
// ============================================================================

/** 判断模块或路由在当前平台是否可见 */
export function isPlatformVisible(platform: Platform | undefined, current: "web" | "desktop"): boolean {
  if (!platform || platform === "both") return true;
  return platform === current;
}

/** 根据路径查找当前激活的模块 */
export function getModuleByPathname(pathname: string): ModuleConfig | null {
  return MODULE_CONFIG.find((m) => m.pathPrefixes.some((p) => pathname.startsWith(p))) ?? null;
}

/** 获取指定平台可见的模块列表（用于路由表注册，含 hideFromNav） */
export function getVisibleModules(platform: "web" | "desktop"): ModuleConfig[] {
  return MODULE_CONFIG.filter((m) => isPlatformVisible(m.platform, platform));
}

/** 获取指定平台主导航应渲染的模块列表（剔除 hideFromNav） */
export function getNavModules(platform: "web" | "desktop"): ModuleConfig[] {
  return getVisibleModules(platform).filter((m) => !m.hideFromNav);
}

/** 获取模块中带 sidebar 元数据的可见路由 */
export function getModuleSidebarItems(moduleId: NavModule, platform: "web" | "desktop") {
  const module = MODULE_CONFIG.find((m) => m.id === moduleId);
  if (!module) return [];
  return module.routes
    .filter((r) => r.sidebar && isPlatformVisible(r.platform, platform))
    .map((r) => ({ ...r.sidebar!, href: r.path }));
}
