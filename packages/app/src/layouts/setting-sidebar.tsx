import { useTranslation } from "react-i18next";

import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useAppConfig } from "@/context/app-config";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { getModuleSidebarItems } from "@/route-config";

export type SettingItemId = "general" | "appearance" | "notifications" | "sessions" | "billing";

// Render order of the sidebar groups. "account" = personal config; "agent" =
// capabilities equipped to the agent. Keeps low-frequency assets (skills,
// knowledge, connections) visually separated from personal toggles.
const GROUP_ORDER = ["account", "agent"] as const;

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
        {GROUP_ORDER.map((group) => {
          const items = visibleItems.filter((item) => (item.group ?? "account") === group);
          if (items.length === 0) return null;
          return (
            <SidebarGroup key={group} className="pb-0 pt-1">
              <SidebarGroupLabel className="text-sidebar-foreground/60 cursor-default font-semibold tracking-wider uppercase select-none">
                {t(`sidebar.groups.${group}`, group)}
              </SidebarGroupLabel>
              <SidebarMenu>
                {items.map((item) => {
                  const isActive =
                    item.href === "/settings" ? pathname === "/settings" : pathname.startsWith(item.href);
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
          );
        })}
      </SidebarContent>
    </ModuleSidebar>
  );
}
