import { PanelLeftOpen } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { AibuddyLogo } from "@/components/aibuddy-logo";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useRouter } from "@/context/router-context";

import { ROOT_ITEMS, type RootItem } from "./nav-root";
import { NavUserMenu } from "./nav-user-menu";

/** Same active rule as the expanded root panel so the highlight doesn't shift on collapse. */
function isItemActive(item: RootItem, pathname: string): boolean {
  if (item.kind === "drill") return pathname.startsWith(item.prefix);
  // /tasks is the new-task entry — exact match so it isn't kept lit on /tasks/:id.
  return item.href === "/tasks" ? pathname === "/tasks" : pathname.startsWith(item.href);
}

/**
 * Collapsed state of the nav sidebar — a true icon rail (not the old L1 menu).
 *
 * Icon size (4) and avatar size (6) mirror the expanded panel so toggling
 * collapse never resizes anything (no flicker). Background appears only on
 * hover / active. Admin is NOT a rail item — it stays inside the avatar menu.
 */
export function NavRail({ onExpand }: { onExpand: () => void }) {
  const { t } = useTranslation("menu");
  const { pathname, navigate } = useRouter();

  return (
    <TooltipProvider delayDuration={300}>
      {/* py-1 matches the content card's py-1 so the logo top + avatar bottom
          align with the floating content card — same as the expanded panel. */}
      <div className="flex h-full flex-col py-1">
        <div className="flex h-[var(--layout-header-height)] shrink-0 items-center justify-center">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onExpand}
                aria-label={t("expand")}
                className="group/logo hover:bg-sidebar-accent relative flex size-8 cursor-pointer items-center justify-center rounded-md transition-colors"
              >
                <AibuddyLogo className="h-6 w-auto transition-opacity group-hover/logo:opacity-0" />
                <PanelLeftOpen className="text-sidebar-foreground absolute size-4 opacity-0 transition-opacity group-hover/logo:opacity-100" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              {t("expand")}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-2 pt-1">
          {ROOT_ITEMS.map((item) => {
            const Icon = item.icon;
            const label = t(item.id);
            const active = isItemActive(item, pathname);
            return (
              <Tooltip key={item.id}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => navigate(item.href)}
                    aria-label={label}
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-md transition-colors",
                      active
                        ? "bg-sidebar-accent text-sidebar-primary"
                        : "text-sidebar-foreground hover:bg-sidebar-accent/50",
                    )}
                  >
                    <Icon className="size-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>

        <NavUserMenu collapsed />
      </div>
    </TooltipProvider>
  );
}
