import { useEffect, useState } from "react";

import { Sidebar, SidebarProvider } from "@/components/ui/sidebar";
import { ZapvolLogo } from "@/components/zapvol-logo";
import { useRouter } from "@/context/router-context";
import { KanbanSidebar } from "@/pages/kanban/components/kanban-sidebar";

import { AdminSidebar } from "./admin-sidebar";
import { ChatSidebar } from "./chat-sidebar";
import { NavRoot } from "./nav-root";
import { NavUserMenu } from "./nav-user-menu";
import { SettingSidebar } from "./setting-sidebar";
import { ToolkitSidebar } from "./toolkit-sidebar";

export type DrillModule = "chats" | "kanban" | "toolkit";

type NavPanel =
  | { kind: "root" }
  | { kind: "drill"; module: DrillModule }
  | { kind: "section"; section: "admin" | "settings" };

/**
 * Maps the current route to the panel that should be showing.
 *
 * Cross-prefix hosting: `/storage` lives inside the toolkit drill panel and
 * `/analytics` inside the admin section, so their routes map to the host panel
 * rather than a panel of their own.
 */
function derivePanel(pathname: string): NavPanel {
  if (pathname.startsWith("/admin") || pathname.startsWith("/analytics")) return { kind: "section", section: "admin" };
  if (pathname.startsWith("/settings")) return { kind: "section", section: "settings" };
  if (pathname.startsWith("/chats")) return { kind: "drill", module: "chats" };
  if (pathname.startsWith("/kanban")) return { kind: "drill", module: "kanban" };
  if (pathname.startsWith("/toolkit") || pathname.startsWith("/storage")) return { kind: "drill", module: "toolkit" };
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
  const { pathname, navigate } = useRouter();
  const [panel, setPanel] = useState<NavPanel>(() => derivePanel(pathname));

  useEffect(() => {
    setPanel(derivePanel(pathname));
  }, [pathname]);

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
      {/* Controlled `open` pins the sidebar expanded — the single-column drill
          model has no icon-rail collapsed state, so we neutralize the shared
          provider's ⌘B collapse shortcut. */}
      <SidebarProvider open onOpenChange={() => {}} asContext>
        <Sidebar collapsible="icon" embedded>
          {/* py-1 matches the content card's py-1 so the logo top + avatar bottom
              align vertically with the floating content card. */}
          <div className="flex h-full flex-col py-1">
            {/* Persistent brand header — fixed across panel switches so the logo
                never flickers when drilling in/out (mirrors the fixed footer). */}
            <div className="flex h-14 shrink-0 items-center gap-2 px-4">
              <ZapvolLogo className="h-6 w-auto" />
              <span className="font-sans text-xl font-bold tracking-tight">zapvol</span>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              {panel.kind === "root" && <NavRoot onDrill={drillTo} />}
              {panel.kind === "drill" && panel.module === "chats" && <ChatSidebar onBack={goHome} />}
              {panel.kind === "drill" && panel.module === "kanban" && <KanbanSidebar onBack={goHome} />}
              {panel.kind === "drill" && panel.module === "toolkit" && <ToolkitSidebar onBack={goHome} />}
              {panel.kind === "section" && panel.section === "admin" && <AdminSidebar onBack={goHome} />}
              {panel.kind === "section" && panel.section === "settings" && <SettingSidebar onBack={goHome} />}
            </div>
            <NavUserMenu />
          </div>
        </Sidebar>
      </SidebarProvider>
    </div>
  );
}
