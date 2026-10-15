import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { useRouter } from "@aibuddy/app/context/router-context";
import { cn } from "@aibuddy/app/lib/utils";

const NAV_ITEMS = [
  { key: "overview", href: "/admin/access/overview" },
  { key: "roles", href: "/admin/access/roles" },
  { key: "rules", href: "/admin/access/rules" },
  { key: "changes", href: "/admin/access/changes" },
  { key: "audit", href: "/admin/access/audit" },
] as const;

export function RbacLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation(["rbac", "admin"]);
  const { pathname, Link } = useRouter();

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", { ns: "admin" }), href: "/admin/users" },
              { label: t("nav.title", { ns: "rbac" }) },
            ]}
          />
        }
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* left nav */}
        <nav className="flex w-44 shrink-0 flex-col gap-0.5 border-r p-2">
          {NAV_ITEMS.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                to={item.href}
                className={cn(
                  "flex h-9 items-center rounded-lg px-3 text-sm transition-colors",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {t(`nav.${item.key}`, { ns: "rbac" })}
              </Link>
            );
          })}
        </nav>

        {/* page content */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </div>
    </div>
  );
}
