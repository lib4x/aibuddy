import type { ElementType } from "react";
import { GitPullRequestArrow, ListTree, Logs, Network, ShieldCheck, Split } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@aibuddy/app/components/ui/sidebar";
import { useRouter } from "@aibuddy/app/context/router-context";
import { ModuleSidebar } from "@aibuddy/app/layouts/module-sidebar";

type NavItem = { key: string; href: string; Icon: ElementType };
type NavGroup = { group: string; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    group: "organization",
    items: [
      { key: "people", href: "/admin/access/people", Icon: Network },
      { key: "roles", href: "/admin/access/roles", Icon: ShieldCheck },
      { key: "rules", href: "/admin/access/rules", Icon: Split },
    ],
  },
  {
    group: "governance",
    items: [
      { key: "changes", href: "/admin/access/changes", Icon: GitPullRequestArrow },
      { key: "audit", href: "/admin/access/audit", Icon: Logs },
    ],
  },
  { group: "reference", items: [{ key: "permissions", href: "/admin/access/permissions", Icon: ListTree }] },
];

export function AccessSidebar() {
  const { t } = useTranslation("rbac");
  const { pathname, Link } = useRouter();

  return (
    <ModuleSidebar title={t("nav.title")}>
      <SidebarContent>
        {NAV_GROUPS.map((group) => (
          <SidebarGroup key={group.group} className="pt-1 pb-0">
            <SidebarGroupLabel className="text-sidebar-foreground/60 cursor-default font-semibold tracking-wider uppercase select-none">
              {t(`nav.groups.${group.group}`)}
            </SidebarGroupLabel>
            <SidebarMenu>
              {group.items.map((item) => {
                const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                const label = t(`nav.${item.key}`);
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
                      <Link to={item.href}>
                        <item.Icon className="size-4 shrink-0" />
                        <span>{label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </ModuleSidebar>
  );
}
