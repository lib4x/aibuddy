import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  Bot,
  Box,
  BrainCircuit,
  Cable,
  CalendarClock,
  FlaskConical,
  GraduationCap,
  Layers,
  Library,
  ListChecks,
  Settings,
  Table2,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { ShieldKeyhole } from "@aibuddy/app/components/icons/shield-keyhole";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@aibuddy/app/components/ui/sidebar";
import { useRouter } from "@aibuddy/app/context/router-context";
import { ModuleSidebar } from "@aibuddy/app/layouts/module-sidebar";

const ADMIN_ITEMS: Array<{ labelKey: string; defaultLabel: string; icon: LucideIcon; href: string }> = [
  { labelKey: "sidebar.users", defaultLabel: "Users", icon: Users, href: "/admin/users" },
  { labelKey: "sidebar.access", defaultLabel: "Access", icon: ShieldKeyhole, href: "/admin/access" },
  { labelKey: "sidebar.agents", defaultLabel: "Agents", icon: Bot, href: "/admin/agents" },
  { labelKey: "sidebar.models", defaultLabel: "Models", icon: BrainCircuit, href: "/admin/models" },
  { labelKey: "sidebar.skills", defaultLabel: "Skills", icon: Box, href: "/admin/skills" },
  { labelKey: "sidebar.knowledge", defaultLabel: "Knowledge", icon: Library, href: "/admin/knowledge" },
  { labelKey: "sidebar.mcp", defaultLabel: "Connectors", icon: Cable, href: "/admin/mcp" },
  { labelKey: "sidebar.tiers", defaultLabel: "Tiers", icon: Layers, href: "/admin/tiers" },
  { labelKey: "sidebar.settings", defaultLabel: "Settings", icon: Settings, href: "/admin/settings" },
  { labelKey: "sidebar.schedules", defaultLabel: "Schedules", icon: CalendarClock, href: "/admin/schedules" },
  { labelKey: "sidebar.tasks", defaultLabel: "Tasks", icon: ListChecks, href: "/admin/tasks" },
  { labelKey: "sidebar.analytics", defaultLabel: "Analytics", icon: BarChart3, href: "/admin/analytics" },
  { labelKey: "sidebar.evaluations", defaultLabel: "Evaluations", icon: FlaskConical, href: "/admin/evaluations" },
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
