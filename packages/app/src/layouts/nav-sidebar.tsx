import { useEffect, useState, type CSSProperties } from "react";
import { ArrowLeft, PanelLeftClose } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AibuddyLogo } from "@/components/aibuddy-logo";
import { AibuddyWordmark } from "@/components/aibuddy-wordmark";
import { Button } from "@/components/ui/button";
import { Sidebar, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRouter } from "@/context/router-context";
import { getModuleById } from "@/route-config";

import { ChatSidebar } from "./chat-sidebar";
import { NavNotificationPrompt } from "./nav-notification-prompt";
import { NavRail } from "./nav-rail";
import { NavRoot } from "./nav-root";
import { NavUserMenu } from "./nav-user-menu";
import { SettingSidebar } from "./setting-sidebar";
import { WorkbenchSidebar } from "./workbench-sidebar";

export type DrillModule = "chats" | "workbench";

type NavPanel =
  | { kind: "root" }
  | { kind: "drill"; module: DrillModule }
  | { kind: "section"; section: "admin" | "settings" | "access" };

/**
 * Maps the current route to the panel that should be showing.
 *
 * `/deliverables` is a plain top-level page (reached from the root nav) and
 * keeps the root panel.
 * Note: /admin/access must be checked before /admin (more specific prefix first).
 */
function derivePanel(pathname: string): NavPanel {
  if (pathname.startsWith("/admin/access") || pathname.startsWith("/admin/orgs"))
    return { kind: "section", section: "access" };
  if (pathname.startsWith("/admin")) return { kind: "section", section: "admin" };
  if (pathname.startsWith("/settings")) return { kind: "section", section: "settings" };
  if (pathname.startsWith("/teams")) return { kind: "drill", module: "chats" };
  // Workbench (BD radar) + career (job-seeker) share one recruiting-domain drill panel.
  if (pathname.startsWith("/workbench") || pathname.startsWith("/career"))
    return { kind: "drill", module: "workbench" };
  return { kind: "root" };
}

/**
 * Single nav sidebar with drill-in navigation.
 *
 * Three panels — root / module drill / section (admin·settings) — swap in
 * place. The visible panel is route-derived (see `derivePanel`): drilling in
 * navigates to the module's route; going back navigates home to `/tasks`. The
 * menu and the content area therefore always stay in sync.
 */
export function NavSidebar() {
  const { t } = useTranslation("menu");
  const { pathname, navigate } = useRouter();
  const { state, isMobile, setOpen } = useSidebar();
  const [panel, setPanel] = useState<NavPanel>(() => derivePanel(pathname));

  useEffect(() => {
    setPanel(derivePanel(pathname));
  }, [pathname]);

  // Desktop collapsed → icon rail. Mobile always shows the full panel (it lives
  // inside the Sheet overlay, which has room), so the rail is desktop-only.
  const collapsed = !isMobile && state === "collapsed";

  // Admin + access own their sidebars in @aibuddy/web-admin; resolve by module id so this
  // shell never imports admin code. Undefined on desktop (modules not registered there).
  const AdminModuleSidebar = getModuleById("admin")?.Sidebar;
  const AccessModuleSidebar = getModuleById("access")?.Sidebar;

  const drillTo = (module: DrillModule, href: string) => {
    setPanel({ kind: "drill", module });
    navigate(href);
  };
  // Back from any drill / section → return to the root home surface. Navigates
  // the route too (not just the menu) so the content area and menu stay in sync.
  const goHome = () => {
    setPanel({ kind: "root" });
    navigate("/tasks");
  };

  return (
    <div className="flex shrink-0 overflow-hidden">
      {/* 3.5rem icon-rail width: size-8 buttons + px-2 fit comfortably. */}
      <Sidebar collapsible="icon" embedded style={{ "--sidebar-width-icon": "3.5rem" } as CSSProperties}>
        {collapsed ? (
          <NavRail onExpand={() => setOpen(true)} />
        ) : (
          // py-1 matches the content card's py-1 so the logo top + avatar bottom
          // align vertically with the floating content card.
          <div className="flex h-full flex-col py-1">
            {/* Persistent brand header — fixed across panel switches so the logo
                never flickers when drilling in/out (mirrors the fixed footer). */}
            <div className="flex h-[var(--layout-header-height)] shrink-0 items-center gap-2 px-4">
              <AibuddyLogo className="h-6 w-auto" />
              <AibuddyWordmark />
              {!isMobile && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      // -mr-1.5 offsets the size-7 button's icon-centering (6px) so this
                      // icon lands on the same vertical line as the drill items' chevrons
                      // below (both sit 16px from the sidebar's right edge).
                      className="text-muted-foreground -mr-1.5 ml-auto size-7"
                      aria-label={t("collapse")}
                      onClick={() => setOpen(false)}
                    >
                      <PanelLeftClose className="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>
                    {t("collapse")}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {panel.kind === "root" && <NavRoot onDrill={drillTo} />}
              {panel.kind === "drill" && panel.module === "chats" && <ChatSidebar />}
              {panel.kind === "drill" && panel.module === "workbench" && <WorkbenchSidebar />}
              {panel.kind === "section" && panel.section === "admin" && AdminModuleSidebar && <AdminModuleSidebar />}
              {panel.kind === "section" && panel.section === "access" && AccessModuleSidebar && <AccessModuleSidebar />}
              {panel.kind === "section" && panel.section === "settings" && <SettingSidebar />}
            </div>
            <div className="relative shrink-0">
              <NavNotificationPrompt />
              {panel.kind === "root" ? (
                <NavUserMenu />
              ) : (
                <div className="flex items-center px-2 py-2">
                  <button
                    type="button"
                    onClick={goHome}
                    className="text-sidebar-foreground hover:bg-sidebar-accent focus-visible:ring-ring flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm transition-colors outline-none focus-visible:ring-2"
                  >
                    <ArrowLeft className="text-muted-foreground size-4 shrink-0" />
                    <span className="truncate">{t("backToApp")}</span>
                  </button>
                  <NavUserMenu compact />
                </div>
              )}
            </div>
          </div>
        )}
      </Sidebar>
    </div>
  );
}
