import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  Bot,
  Box,
  BrainCircuit,
  Cable,
  CalendarClock,
  ChartPie,
  GraduationCap,
  Layers,
  Library,
  ListChecks,
  Table2,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

const ADMIN_ITEMS: Array<{ labelKey: string; defaultLabel: string; icon: LucideIcon; href: string }> = [
  { labelKey: "sidebar.users", defaultLabel: "Users", icon: Users, href: "/admin/users" },
  // Analytics relocated from the user-facing nav into the admin menu — it is an
  // operator / ops view, not part of the day-to-day user navigation.
  { labelKey: "sidebar.analytics", defaultLabel: "Analytics", icon: BarChart3, href: "/analytics" },
  { labelKey: "sidebar.agents", defaultLabel: "Agents", icon: Bot, href: "/admin/agents" },
  { labelKey: "sidebar.models", defaultLabel: "Models", icon: BrainCircuit, href: "/admin/models" },
  { labelKey: "sidebar.mcp", defaultLabel: "MCP", icon: Cable, href: "/admin/mcp" },
  { labelKey: "sidebar.skills", defaultLabel: "Skills", icon: Box, href: "/admin/skills" },
  { labelKey: "sidebar.knowledge", defaultLabel: "Knowledge", icon: Library, href: "/admin/knowledge" },
  { labelKey: "sidebar.tiers", defaultLabel: "Tiers", icon: Layers, href: "/admin/tiers" },
  { labelKey: "sidebar.schedules", defaultLabel: "Schedules", icon: CalendarClock, href: "/admin/schedules" },
  { labelKey: "sidebar.tasks", defaultLabel: "Tasks", icon: ListChecks, href: "/admin/tasks" },
  { labelKey: "sidebar.reports", defaultLabel: "Reports", icon: ChartPie, href: "/admin/reports" },
  { labelKey: "sidebar.monitoring", defaultLabel: "Monitoring", icon: Activity, href: "/admin/monitoring" },
  { labelKey: "sidebar.tableUsers", defaultLabel: "Table Users", icon: Table2, href: "/admin/table-users" },
  {
    labelKey: "sidebar.tableCourses",
    defaultLabel: "Table Courses",
    icon: GraduationCap,
    href: "/admin/table-courses",
  },
];

export function AdminSidebar({ onBack }: { onBack?: () => void }) {
  const { pathname, Link } = useRouter();
  const { t } = useTranslation("admin");

  return (
    <ModuleSidebar title={t("sidebar.title")} onBack={onBack}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {ADMIN_ITEMS.map((item) => {
              const isActive = pathname.startsWith(item.href);
              const IconComponent = item.icon;
              const label = t(item.labelKey, item.defaultLabel);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
                    <Link to={item.href}>
                      <IconComponent className="size-4 shrink-0" />
                      <span>{label}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </ModuleSidebar>
  );
}
