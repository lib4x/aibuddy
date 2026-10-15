import { adminPagePermissions } from "@aibuddy/app/lib/admin-access";
import { hasAnyPermission } from "@aibuddy/app/lib/access";
import { useSession } from "@aibuddy/app/hooks/use-auth";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  Box,
  BrainCircuit,
  Cable,
  CalendarClock,
  FlaskConical,
  Layers,
  Library,
  ListChecks,
  Settings,
  Users,
  Wand2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { ShieldKeyhole } from "@aibuddy/app/components/icons/shield-keyhole";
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

type AdminItem = { labelKey: string; defaultLabel: string; icon: LucideIcon; href: string };
type AdminGroup = { labelKey: string; defaultLabel: string; items: AdminItem[] };

const ADMIN_GROUPS: AdminGroup[] = [
  {
    labelKey: "sidebar.groups.users",
    defaultLabel: "Users & Access",
    items: [
      { labelKey: "sidebar.users", defaultLabel: "Users", icon: Users, href: "/admin/users" },
      { labelKey: "sidebar.access", defaultLabel: "Access", icon: ShieldKeyhole, href: "/admin/access" },
      { labelKey: "sidebar.tiers", defaultLabel: "Tiers", icon: Layers, href: "/admin/tiers" },
    ],
  },
  {
    labelKey: "sidebar.groups.platform",
    defaultLabel: "Platform",
    items: [
      { labelKey: "sidebar.studio", defaultLabel: "Studio", icon: Wand2, href: "/admin/studio" },
      { labelKey: "sidebar.models", defaultLabel: "Models", icon: BrainCircuit, href: "/admin/models" },
      { labelKey: "sidebar.skills", defaultLabel: "Skills", icon: Box, href: "/admin/skills" },
      { labelKey: "sidebar.knowledge", defaultLabel: "Knowledge", icon: Library, href: "/admin/knowledge" },
      { labelKey: "sidebar.mcp", defaultLabel: "Connectors", icon: Cable, href: "/admin/mcp" },
      { labelKey: "sidebar.settings", defaultLabel: "Settings", icon: Settings, href: "/admin/settings" },
    ],
  },
  {
    labelKey: "sidebar.groups.operations",
    defaultLabel: "Operations",
    items: [
      { labelKey: "sidebar.tasks", defaultLabel: "Tasks", icon: ListChecks, href: "/admin/tasks" },
      { labelKey: "sidebar.schedules", defaultLabel: "Schedules", icon: CalendarClock, href: "/admin/schedules" },
      { labelKey: "sidebar.analytics", defaultLabel: "Analytics", icon: BarChart3, href: "/admin/analytics" },
      { labelKey: "sidebar.evaluations", defaultLabel: "Evaluations", icon: FlaskConical, href: "/admin/evaluations" },
      { labelKey: "sidebar.monitoring", defaultLabel: "Monitoring", icon: Activity, href: "/admin/monitoring" },
    ],
  },
];

export function AdminSidebar({ onBack }: { onBack?: () => void }) {
  const { data: user } = useSession();
  const visibleGroups = ADMIN_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => hasAnyPermission(user, adminPagePermissions(item.href))) })).filter((group) => group.items.length > 0);
  const { pathname, Link } = useRouter();
  const { t } = useTranslation("admin");

  return (
    <ModuleSidebar title={t("sidebar.title")} onBack={onBack}>
      <SidebarContent>
        {visibleGroups.map((group) => (
          <SidebarGroup key={group.labelKey} className="pb-0 pt-1">
            <SidebarGroupLabel className="text-sidebar-foreground/60 cursor-default font-semibold tracking-wider uppercase select-none">
              {t(group.labelKey, group.defaultLabel)}
            </SidebarGroupLabel>
            <SidebarMenu>
              {group.items.map((item) => {
                const isActive = pathname.startsWith(item.href);
                const IconComponent = item.icon;
                const label = t(item.labelKey, item.defaultLabel);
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
        ))}
      </SidebarContent>
    </ModuleSidebar>
  );
}
