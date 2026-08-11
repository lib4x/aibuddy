import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Bell,
  Box,
  Cable,
  CalendarDays,
  CreditCard,
  GalleryVertical,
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

import type { Platform } from "@aibuddy/common";

import { AccessPage } from "@/pages/admin/access/access-page";
import { AgentEditPage } from "@/pages/admin/agent-edit-page";
import { AgentsPage } from "@/pages/admin/agents-page";
import { AnalyticsPage } from "@/pages/admin/analytics-page";
import { KnowledgeAdminPage } from "@/pages/admin/knowledge-admin-page";
import { McpAdminPage } from "@/pages/admin/mcp-admin-page";
import { ModelsPage } from "@/pages/admin/models-page";
import { MonitoringPage } from "@/pages/admin/monitoring-page";
import { AdminSchedulesPage } from "@/pages/admin/schedules-page";
import { SkillsAdminPage } from "@/pages/admin/skills-admin-page";
import { TableCoursesPage } from "@/pages/admin/table-courses-page";
import { TableUsersPage } from "@/pages/admin/table-users-page";
import { AdminTaskDetailPage } from "@/pages/admin/task-detail-page";
import { AdminTasksPage } from "@/pages/admin/tasks-page";
import { TiersPage } from "@/pages/admin/tiers-page";
import { UserEditPage } from "@/pages/admin/user-edit-page";
import { UsersPage } from "@/pages/admin/users-page";
import { CalendarPage } from "@/pages/calendar/calendar-page";
import { ChatDetailPage } from "@/pages/chat/chat-detail-page";
import { ChatLandingPage } from "@/pages/chat/chat-landing-page";
import { ExpertsPage } from "@/pages/experts/experts-page";
import { DeliverablesPage } from "@/pages/deliverables/deliverables-page";
import { TeamDemoPage } from "@/pages/dev/team-demo-page";
import { KanbanPage } from "@/pages/kanban/kanban-page";
import { KnowledgeDetailPage } from "@/pages/knowledge/knowledge-detail-page";
import { KnowledgeListPage } from "@/pages/knowledge/knowledge-list-page";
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
import { BoardPage } from "@/pages/workbench/board-page";
import { CompanyPage } from "@/pages/workbench/company-page";
import { DashboardPage } from "@/pages/workbench/dashboard-page";
import { JobPage } from "@/pages/workbench/job-page";
import { PersonPage } from "@/pages/workbench/person-page";
import { TalentPage } from "@/pages/workbench/talent-page";
import { TalentsPage } from "@/pages/workbench/talents-page";
import { WorkbenchPage } from "@/pages/workbench/workbench-page";

// ============================================================================
// Types
// ============================================================================

export type NavModule =
  | "ai"
  | "chats"
  | "kanban"
  | "workbench"
  | "calendar"
  | "deliverables"
  | "admin"
  | "settings";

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
    /**
     * Settings-sidebar grouping. "account" = personal / billing config (low-touch,
     * set once); "agent" = capabilities you equip the agent with (skills, knowledge,
     * connections). Splitting the two keeps low-frequency assets findable instead of
     * buried among personal toggles. Defaults to "account" when omitted.
     */
    group?: "account" | "agent";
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

function WorkbenchCompanyRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <CompanyPage id={id} />;
}

function WorkbenchJobRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <JobPage id={id} />;
}

function WorkbenchTalentRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <TalentPage id={id} />;
}

function WorkbenchPersonRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <PersonPage id={id} />;
}

// ============================================================================
// 模块配置 — 单一数据源
// ============================================================================

export const MODULE_CONFIG: ModuleConfig[] = [
  // 核心业务 —— agent-native 主战场,主导航首位。从外部迁移的独立客户端特性(自带 store + mock 数据)。
  {
    id: "workbench",
    label: "Workbench",
    icon: GalleryVertical,
    href: "/workbench",
    pathPrefixes: ["/workbench"],
    position: "top",
    // 深链 ?tab 走 window.location.search,桌面端 HashRouter 取不到 —— 先 web-only。
    platform: "web",
    routes: [
      { path: "/workbench", element: <WorkbenchPage /> },
      { path: "/workbench/board", element: <BoardPage /> },
      { path: "/workbench/dashboard", element: <DashboardPage /> },
      { path: "/workbench/companies/:id", element: <WorkbenchCompanyRoute /> },
      { path: "/workbench/jobs/:id", element: <WorkbenchJobRoute /> },
      { path: "/workbench/talents", element: <TalentsPage /> },
      { path: "/workbench/talents/:id", element: <WorkbenchTalentRoute /> },
      { path: "/workbench/people/:id", element: <WorkbenchPersonRoute /> },
    ],
  },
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
      { path: "/schedules/new", element: <ScheduleEditPage /> },
      { path: "/schedules/:id", element: <ScheduleDetailPage /> },
      { path: "/schedules/:id/edit", element: <ScheduleEditPage /> },
    ],
  },
  {
    id: "chats",
    label: "Chats",
    icon: Users,
    // Route path is /teams (the product surface is "teams"); the module id, data,
    // API (/api/chats), and ChatService all stay "chats" — a team is still a
    // conversation between people and agents.
    href: "/teams",
    pathPrefixes: ["/teams"],
    position: "top",
    routes: [
      { path: "/teams", element: <ChatLandingPage /> },
      { path: "/teams/experts", element: <ExpertsPage /> },
      { path: "/teams/:id", element: <ChatDetailRoute /> },
    ],
  },
  {
    id: "kanban",
    label: "Kanban",
    icon: LayoutDashboard,
    href: "/kanban",
    pathPrefixes: ["/kanban"],
    position: "top",
    // 路由保留,先从主导航隐藏(被「项目」取代)。
    hideFromNav: true,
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
      { path: "/admin/access", element: <AccessPage /> },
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
      { path: "/admin/analytics", element: <AnalyticsPage /> },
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
    // Two sidebar groups: "account" (personal / billing) then "agent" (capabilities
    // you equip the agent with). Route order here drives the in-group render order.
    routes: [
      {
        path: "/settings",
        element: <GeneralPage />,
        sidebar: { id: "general", icon: Settings, i18nKey: "sidebar.general", group: "account" },
      },
      {
        path: "/settings/preferences",
        element: <PreferencesPage />,
        sidebar: { id: "preferences", icon: Sparkles, i18nKey: "sidebar.preferences", group: "account" },
      },
      {
        path: "/settings/appearance",
        element: <AppearancePage />,
        sidebar: { id: "appearance", icon: Palette, i18nKey: "sidebar.appearance", group: "account" },
      },
      {
        path: "/settings/notifications",
        element: <NotificationsPage />,
        sidebar: { id: "notifications", icon: Bell, i18nKey: "sidebar.notifications", group: "account" },
      },
      {
        path: "/settings/billing",
        element: <BillingPage />,
        sidebar: { id: "billing", icon: CreditCard, i18nKey: "sidebar.billing", group: "account" },
      },
      {
        path: "/settings/skills",
        element: <SkillsPage />,
        sidebar: { id: "skills", icon: Box, i18nKey: "sidebar.skills", group: "agent" },
      },
      // Knowledge base — a reference asset you equip the agent with, sibling to Skills.
      // Web-only until the desktop SQLite knowledge repository lands.
      {
        path: "/settings/knowledge",
        element: <KnowledgeListPage />,
        platform: "web",
        sidebar: { id: "knowledge", icon: Library, i18nKey: "sidebar.knowledge", group: "agent" },
      },
      { path: "/settings/knowledge/:id", element: <KnowledgeDetailRoute />, platform: "web" },
      {
        path: "/settings/api-keys",
        element: <ApiKeysPage />,
        sidebar: { id: "apiKeys", icon: UserKey, i18nKey: "sidebar.apiKeys", group: "agent" },
      },
      {
        path: "/settings/mcp",
        element: <McpPage />,
        sidebar: { id: "mcp", icon: Cable, i18nKey: "sidebar.mcp", group: "agent" },
      },
      {
        path: "/settings/browser-extension",
        element: <BrowserExtensionPage />,
        sidebar: { id: "browserExtension", icon: Globe, i18nKey: "sidebar.browserExtension", group: "agent" },
      },
    ],
  },
];

// ============================================================================
// 模块注册表 —— host 组装
// ============================================================================

// Base modules live in MODULE_CONFIG. Hosts that ship extra top-level surfaces
// (web ships admin) register them at bootstrap, BEFORE first render, via
// registerModules(). Desktop registers nothing, so admin is neither routed nor
// navigable there — and, once admin lives in @aibuddy/admin, not even imported.
let registeredModules: ModuleConfig[] = [];

/** Register host-provided modules (e.g. web registers ADMIN_MODULE). Call once at bootstrap. */
export function registerModules(modules: ModuleConfig[]): void {
  registeredModules = modules;
}

/** Base + host-registered modules — the full set every route/nav helper reads. */
function allModules(): ModuleConfig[] {
  return registeredModules.length > 0 ? [...MODULE_CONFIG, ...registeredModules] : MODULE_CONFIG;
}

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
  return allModules().find((m) => m.pathPrefixes.some((p) => pathname.startsWith(p))) ?? null;
}

/** 获取指定平台可见的模块列表（用于路由表注册，含 hideFromNav） */
export function getVisibleModules(platform: "web" | "desktop"): ModuleConfig[] {
  return allModules().filter((m) => isPlatformVisible(m.platform, platform));
}

/** 获取指定平台主导航应渲染的模块列表（剔除 hideFromNav） */
export function getNavModules(platform: "web" | "desktop"): ModuleConfig[] {
  return getVisibleModules(platform).filter((m) => !m.hideFromNav);
}

/** 获取模块中带 sidebar 元数据的可见路由 */
export function getModuleSidebarItems(moduleId: NavModule, platform: "web" | "desktop") {
  const module = allModules().find((m) => m.id === moduleId);
  if (!module) return [];
  return module.routes
    .filter((r) => r.sidebar && isPlatformVisible(r.platform, platform))
    .map((r) => ({ ...r.sidebar!, href: r.path }));
}
