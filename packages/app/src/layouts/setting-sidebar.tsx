import type { LucideIcon } from "lucide-react";
import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import type { ThemeMode } from "@/components/ui/theme-settings";
import { useAppConfig } from "@/context/app-config";
import { usePlatform } from "@/context/platform-context";
import { useRouter } from "@/context/router-context";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { getModuleSidebarItems } from "@/route-config";
import { useTheme } from "@/theme/theme-provider";

export type SettingItemId = "general" | "appearance" | "notifications" | "sessions" | "billing";

function ThemeModeToggle() {
  const { themeMode, setThemeMode } = useTheme();
  const { t } = useTranslation("settings");

  const themeModes: Array<{ value: ThemeMode; icon: LucideIcon; label: string }> = [
    { value: "light", icon: Sun, label: t("theme.light", "Light") },
    { value: "dark", icon: Moon, label: t("theme.dark", "Dark") },
    { value: "system", icon: Monitor, label: t("theme.system", "System") },
  ];

  return (
    <div className="bg-secondary flex rounded-lg p-1">
      {themeModes.map((mode) => (
        <button
          key={mode.value}
          onClick={() => setThemeMode(mode.value)}
          className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all ${
            themeMode === mode.value
              ? "bg-popover text-popover-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
          title={mode.label}
        >
          <mode.icon className="size-3.5" />
          <span>{mode.label}</span>
        </button>
      ))}
    </div>
  );
}

export function SettingSidebar() {
  const { pathname, Link } = useRouter();
  const { excludeSettingItems = [] } = useAppConfig();
  const { t } = useTranslation("settings");
  const platform = usePlatform();

  const visibleItems = getModuleSidebarItems("settings", platform).filter(
    (item) => !excludeSettingItems.includes(item.id as SettingItemId),
  );

  return (
    <ModuleSidebar title={t("sidebar.title", "Settings")}>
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

      <SidebarFooter className="group-data-[collapsible=icon]:hidden">
        <ThemeModeToggle />
      </SidebarFooter>
    </ModuleSidebar>
  );
}
