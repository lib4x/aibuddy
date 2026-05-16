import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

const ADMIN_ITEMS = [
  { labelKey: "sidebar.users", icon: "mdi:account-group-outline", href: "/admin/users" },
  { labelKey: "sidebar.agents", icon: "mdi:head-cog-outline", href: "/admin/agents" },
  { labelKey: "sidebar.models", icon: "mdi:brain", href: "/admin/models" },
  { labelKey: "sidebar.mcp", icon: "mdi:puzzle-outline", href: "/admin/mcp" },
  { labelKey: "sidebar.skills", icon: "mdi:file-document-outline", href: "/admin/skills" },
  { labelKey: "sidebar.tiers", icon: "mdi:tune-variant", href: "/admin/tiers" },
  { labelKey: "sidebar.schedules", icon: "mdi:calendar-clock-outline", href: "/admin/schedules" },
  { labelKey: "sidebar.reports", icon: "mdi:chart-box-outline", href: "/admin/reports" },
  { labelKey: "sidebar.projects", icon: "mdi:folder-outline", href: "/admin/projects" },
  { labelKey: "sidebar.tableUsers", icon: "mdi:table-account", href: "/admin/table-users" },
  { labelKey: "sidebar.tableCourses", icon: "mdi:table-star", href: "/admin/table-courses" },
];

export function AdminSidebar() {
  const { pathname, navigate } = useRouter();
  const { t } = useTranslation("admin");

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {ADMIN_ITEMS.map((item) => {
              const isActive = pathname.startsWith(item.href);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton isActive={isActive} tooltip={t(item.labelKey)} onClick={() => navigate(item.href)}>
                    <Icon icon={item.icon} className="size-4 shrink-0" />
                    <span>{t(item.labelKey)}</span>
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
