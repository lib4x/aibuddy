import type { LucideIcon } from "lucide-react";
import {
  Bot,
  BrainCircuit,
  Cable,
  CalendarClock,
  ChartPie,
  Folder,
  GraduationCap,
  Layers,
  Puzzle,
  Table2,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

const ADMIN_ITEMS: Array<{ labelKey: string; icon: LucideIcon; href: string }> = [
  { labelKey: "sidebar.users", icon: Users, href: "/admin/users" },
  { labelKey: "sidebar.agents", icon: Bot, href: "/admin/agents" },
  { labelKey: "sidebar.models", icon: BrainCircuit, href: "/admin/models" },
  { labelKey: "sidebar.mcp", icon: Cable, href: "/admin/mcp" },
  { labelKey: "sidebar.skills", icon: Puzzle, href: "/admin/skills" },
  { labelKey: "sidebar.tiers", icon: Layers, href: "/admin/tiers" },
  { labelKey: "sidebar.schedules", icon: CalendarClock, href: "/admin/schedules" },
  { labelKey: "sidebar.reports", icon: ChartPie, href: "/admin/reports" },
  { labelKey: "sidebar.projects", icon: Folder, href: "/admin/projects" },
  { labelKey: "sidebar.tableUsers", icon: Table2, href: "/admin/table-users" },
  { labelKey: "sidebar.tableCourses", icon: GraduationCap, href: "/admin/table-courses" },
];

export function AdminSidebar() {
  const { pathname, Link } = useRouter();
  const { t } = useTranslation("admin");

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {ADMIN_ITEMS.map((item) => {
              const isActive = pathname.startsWith(item.href);
              const IconComponent = item.icon;
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive} tooltip={t(item.labelKey)}>
                    <Link to={item.href}>
                      <IconComponent className="size-4 shrink-0" />
                      <span>{t(item.labelKey)}</span>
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
