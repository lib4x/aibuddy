import { useTranslation } from "react-i18next";

import { SidebarContent, SidebarGroup, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useAppConfig } from "@/context/app-config";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { getModuleSidebarItems } from "@/route-config";

export type SettingItemId = "general" | "appearance" | "notifications" | "sessions" | "billing";

export function SettingSidebar({ onBack }: { onBack?: () => void }) {
  const { pathname, Link } = useRouter();
  const { excludeSettingItems = [] } = useAppConfig();
  const { t } = useTranslation("settings");
  const platform = usePlatform();

  const visibleItems = getModuleSidebarItems("settings", platform).filter(
    (item) => !excludeSettingItems.includes(item.id as SettingItemId),
  );

  return (
    <ModuleSidebar title={t("sidebar.title", "Settings")} onBack={onBack}>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {visibleItems.map((item) => {
              const isActive = item.href === "/settings" ? pathname === "/settings" : pathname.startsWith(item.href);
              const IconComponent = item.icon;
              const label = t(item.i18nKey, item.id);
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
