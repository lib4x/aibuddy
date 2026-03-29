import { Outlet } from "react-router-dom";

import { AuthGuard } from "@/components/auth-guard";
import { DesktopTitleBar } from "@/components/layout/desktop-title-bar";
import { usePlatform } from "@/context/platform-context";

import { NavPrimary } from "./nav-primary";
import { NavSecondary } from "./nav-secondary";

/**
 * 主布局：
 * - Desktop: DesktopTitleBar（自定义标题栏） + NavPrimary + NavSecondary + 内容区
 * - Web: NavPrimary + NavSecondary + 内容区
 */
export function MainLayout() {
  const platform = usePlatform();

  return (
    <AuthGuard>
      <div className="flex h-svh w-full flex-col overflow-hidden">
        {platform === "desktop" && <DesktopTitleBar />}
        <div className="bg-sidebar-nav flex flex-1 overflow-hidden">
          <NavPrimary />
          <div className="flex flex-1 gap-0.5 overflow-hidden py-1 pr-1">
            <NavSecondary />
            <Outlet />
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
