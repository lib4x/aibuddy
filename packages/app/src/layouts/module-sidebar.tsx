import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SidebarHeader } from "@/components/ui/sidebar";

interface ModuleSidebarProps {
  title: string;
  /**
   * When provided, the whole header row becomes a back control returning to the
   * root panel (full-row hit target, styled like a root menu item).
   */
  onBack?: () => void;
  children: ReactNode;
}

/**
 * Shared shell for all drill / section sidebars.
 *
 * Header: a full-row back button when `onBack` is set — its label names the
 * destination ("Back to app"), not the current module, because back always
 * returns to the app root. `title` stays as the button's accessible name so
 * screen readers still get module context. ArrowLeft fills its box, so it
 * aligns to the 16px icon baseline without an optical nudge.
 */
export function ModuleSidebar({ title, onBack, children }: ModuleSidebarProps) {
  const { t } = useTranslation("menu");
  return (
    <div className="bg-sidebar text-sidebar-foreground flex h-full flex-col overflow-hidden">
      <SidebarHeader className="p-0">
        {onBack ? (
          <div className="px-2 py-1">
            <button
              type="button"
              onClick={onBack}
              aria-label={title}
              className="text-sidebar-foreground hover:bg-sidebar-accent flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left transition-colors outline-none"
            >
              <ArrowLeft className="text-muted-foreground size-4 shrink-0" />
              <span className="flex-1 truncate text-sm font-semibold">{t("backToApp")}</span>
            </button>
          </div>
        ) : (
          <div className="flex h-10 shrink-0 items-center gap-2 px-3">
            <span className="flex-1 truncate text-sm font-semibold">{title}</span>
          </div>
        )}
      </SidebarHeader>
      {children}
    </div>
  );
}
