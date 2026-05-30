import type { LucideIcon } from "lucide-react";
import { Activity, BarChart3, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";

const ANALYTICS_ITEMS: Array<{ labelKey: string; icon: LucideIcon; href: string }> = [
  { labelKey: "sidebar.dashboard", icon: BarChart3, href: "/analytics" },
  { labelKey: "sidebar.reports", icon: FileText, href: "/analytics/reports" },
  { labelKey: "sidebar.realtime", icon: Activity, href: "/analytics/realtime" },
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
