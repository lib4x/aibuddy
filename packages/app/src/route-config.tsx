import type { ComponentType, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Bell,
  Box,
  Brain,
  Cable,
  Compass,
  CreditCard,
  GalleryVertical,
  Library,
  ListTodo,
  PackageCheck,
  Palette,
  Settings,
  SlidersHorizontal,
  Sparkles,
  UserKey,
  Users,
} from "lucide-react";
import { useParams } from "react-router-dom";

import type { Platform } from "@aibuddy/common";

import type { AccessRule } from "@/lib/access";
import { JobPage as CareerJobPage } from "@/pages/career/job-page";
import { JobsPage as CareerJobsPage } from "@/pages/career/jobs-page";
import { ResumePage as CareerResumePage } from "@/pages/career/resume-page";
import { ChatDetailPage } from "@/pages/chat/chat-detail-page";
import { ChatLandingPage } from "@/pages/chat/chat-landing-page";
import { DeliverablesPage } from "@/pages/deliverables/deliverables-page";
import { ExpertEditorPage } from "@/pages/experts/expert-editor-page";
import { ExpertsPage } from "@/pages/experts/experts-page";
import { TeamEditorPage } from "@/pages/experts/team-editor-page";
import { KnowledgeDetailPage } from "@/pages/knowledge/knowledge-detail-page";
import { KnowledgeListPage } from "@/pages/knowledge/knowledge-list-page";
import { SchedulePage } from "@/pages/schedule/schedule-page";
import { AppearancePage } from "@/pages/settings/appearance-page";
import { BillingPage } from "@/pages/settings/billing-page";
import { GeneralPage } from "@/pages/settings/general-page";
import { NotificationsPage } from "@/pages/settings/notifications-page";
import { PreferencesPage } from "@/pages/settings/preferences-page";
import { AllTasksPage } from "@/pages/task/all-tasks-page";
import { TaskDetailPage } from "@/pages/task/task-detail-page";
import { TaskNewPage } from "@/pages/task/task-new-page";
import { ApiKeysPage } from "@/pages/toolkit/api-keys-page";
import { McpPage } from "@/pages/toolkit/mcp-page";
import { MemoryPage } from "@/pages/toolkit/memory-page";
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
  | "workbench"
  | "career"
  | "calendar"
  | "deliverables"
  | "admin"
  | "access"
  | "settings";

export interface RouteEntry {
  path: string;
  element: ReactNode;
  /** 支持的平台，默认 "both" */
  platform?: Platform;
  /**
   * Per-route access override. Falls back to the owning module's `access` when
   * omitted. Only needed for the rare module that mixes access levels — most
   * gating is declared once at the module level. See {@link ModuleConfig.access}.
   */
  access?: AccessRule;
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
  /**
   * Access requirement for the whole module. When set, every route in the
   * module is gated by it (nav entry hidden + `RouteGate` renders 403 on direct
   * navigation) unless a `RouteEntry.access` overrides. Access boundaries in
   * this product are module-shaped (e.g. the entire admin surface), so gating
   * lives here — one declaration covers all the module's routes. Omit for
   * open modules (authentication alone suffices).
   */
  access?: AccessRule;
  /**
   * Optional L2 sidebar component for this module, rendered by the nav shell when
   * the module is active. Lets a module OWN its sidebar instead of the nav shell
   * hardcoding it by id — used so `@aibuddy/web-admin` supplies its own sidebar without
   * app importing admin code (app ↛ admin). `onBack` is passed by the drill-in nav.
   */
  Sidebar?: ComponentType<{ onBack?: () => void }>;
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

function ExpertEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <ExpertEditorPage id={id} />;
}

function TeamEditRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <TeamEditorPage id={id} />;
}

function KnowledgeDetailRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <KnowledgeDetailPage id={id} />;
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

function CareerJobRoute() {
  const { id } = useParams<{ id: string }>();
  if (!id) return null;
  return <CareerJobPage id={id} />;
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
  // 职途 Career —— 求职者视角(职位维度),与 workbench(BD·公司维度)共享招聘域实体,
  // 但独立模块、独立导航。web-only(与 workbench 同,复用其后端编排)。
  {
    id: "career",
    label: "Career",
    icon: Compass,
    href: "/career",
    pathPrefixes: ["/career"],
    position: "top",
    platform: "web",
    // Nav entry lives inside the workbench drill menu (same recruiting domain), not as a
    // standalone L1 module — this entry exists only to register the /career routes.
    hideFromNav: true,
    routes: [
      { path: "/career", element: <CareerJobsPage /> },
      { path: "/career/jobs/:id", element: <CareerJobRoute /> },
      { path: "/career/resume", element: <CareerResumePage /> },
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
      { path: "/schedules", element: <SchedulePage /> },
      { path: "/schedules/new", element: <SchedulePage /> },
      { path: "/schedules/:id", element: <SchedulePage /> },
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
      { path: "/teams/experts/:id/edit", element: <ExpertEditRoute /> },
      { path: "/teams/experts/team/new", element: <TeamEditorPage /> },
      { path: "/teams/experts/team/:id/edit", element: <TeamEditRoute /> },
      { path: "/teams/:id", element: <ChatDetailRoute /> },
    ],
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
      // API keys lead the "agent" group — the credential foundation everything
      // else builds on. Route order here drives the in-group render order.
      {
        path: "/settings/api-keys",
        element: <ApiKeysPage />,
        sidebar: { id: "apiKeys", icon: UserKey, i18nKey: "sidebar.apiKeys", group: "agent" },
      },
      {
        path: "/settings/skills",
        element: <SkillsPage />,
        sidebar: { id: "skills", icon: Box, i18nKey: "sidebar.skills", group: "agent" },
      },
      // Knowledge base — a reference asset you equip the agent with, sibling to Skills.
      // Both platforms: server over PG, desktop over the SQLite knowledge repository.
      {
        path: "/settings/knowledge",
        element: <KnowledgeListPage />,
        sidebar: { id: "knowledge", icon: Library, i18nKey: "sidebar.knowledge", group: "agent" },
      },
      { path: "/settings/knowledge/:id", element: <KnowledgeDetailRoute /> },
      // Memory — what the agent remembers about you across sessions. Web-only for now
      // (the fs-backed store already runs on desktop; the IPC surface is deferred).
      {
        path: "/settings/memory",
        element: <MemoryPage />,
        platform: "web",
        sidebar: { id: "memory", icon: Brain, i18nKey: "sidebar.memory", group: "agent" },
      },
      {
        path: "/settings/mcp",
        element: <McpPage />,
        sidebar: { id: "mcp", icon: Cable, i18nKey: "sidebar.mcp", group: "agent" },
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
// navigable there — and, once admin lives in @aibuddy/web-admin, not even imported.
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

/** 根据路径查找当前激活的模块 — 选最长前缀匹配，避免 /admin 吞掉 /admin/access */
export function getModuleByPathname(pathname: string): ModuleConfig | null {
  let best: ModuleConfig | null = null;
  let bestLen = 0;
  for (const m of allModules()) {
    for (const prefix of m.pathPrefixes) {
      if (pathname.startsWith(prefix) && prefix.length > bestLen) {
        best = m;
        bestLen = prefix.length;
      }
    }
  }
  return best;
}

/** Look up a module by id across base + host-registered modules (e.g. the admin module). */
export function getModuleById(id: string): ModuleConfig | null {
  return allModules().find((m) => m.id === id) ?? null;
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
