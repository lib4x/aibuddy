import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

const ANALYTICS_ITEMS = [
  { labelKey: "sidebar.dashboard", icon: "mdi:chart-bar", href: "/analytics" },
  { labelKey: "sidebar.reports", icon: "mdi:text-box-outline", href: "/analytics/reports" },
  { labelKey: "sidebar.realtime", icon: "mdi:pulse", href: "/analytics/realtime" },
];

export function AnalyticsSidebar() {
  const { t } = useTranslation("analytics");
  const { pathname, Link } = useRouter();

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {ANALYTICS_ITEMS.map((item) => {
              const isActive = pathname === item.href;
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton asChild isActive={isActive} tooltip={t(item.labelKey)}>
                    <Link to={item.href}>
                      <Icon icon={item.icon} className="size-4 shrink-0" />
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
