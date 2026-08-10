import { BarChart3, Briefcase, Building2, LayoutGrid, Radar, Users, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import { COMPANIES } from "@/pages/workbench/data";
import { filterOpps } from "@/pages/workbench/lib/opportunity-vm";
import { useWorkbenchUIStore } from "@/pages/workbench/store/workbench-store";

import { ModuleSidebar } from "./module-sidebar";

/**
 * 工作台二级菜单 —— 设计稿左侧 216px 导航搬进 aibuddy 的 drill 面板。
 *
 * 六个模块入口 + 「我关注的企业」。外层壳（返回行、宽度、背景）由 ModuleSidebar 提供。
 * 菜单项复用标准 SidebarMenuButton，hover / active 样式与主菜单（NavRoot）一致。
 */

const WATCH = ["c1", "c2", "c3", "c8", "hc", "phs"];

const ITEMS: { id: string; href: string; icon: LucideIcon }[] = [
  { id: "radar", href: "/workbench", icon: Radar },
  { id: "board", href: "/workbench/board", icon: LayoutGrid },
  { id: "company", href: "/workbench/companies/c1", icon: Building2 },
  { id: "job", href: "/workbench/jobs/j1", icon: Briefcase },
  { id: "talents", href: "/workbench/talents", icon: Users },
  { id: "dash", href: "/workbench/dashboard", icon: BarChart3 },
];

export function WorkbenchSidebar({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation("workbench");
  const { t: tMenu } = useTranslation("menu");
  const { pathname, navigate } = useRouter();
  const { q, industry, sigs, minScore, fresh } = useWorkbenchUIStore();

  const radarCount = filterOpps({ q, industry, sigs, minScore, fresh }).length;

  const isActive = (id: string, href: string) => {
    if (id === "radar") return pathname === "/workbench";
    if (id === "company") return pathname.startsWith("/workbench/companies");
    if (id === "job") return pathname.startsWith("/workbench/jobs");
    return pathname.startsWith(href);
  };

  return (
    <ModuleSidebar title={tMenu("workbench")} onBack={onBack}>
      <ScrollArea className="flex-1">
      <div className="px-2 pt-1">
        {/* 返回行已显示「工作台」标题，无需再重复分组标题，直接展示模块入口 */}
        <SidebarMenu className="gap-0.5">
          {ITEMS.map((item) => {
            const active = isActive(item.id, item.href);
            const Icon = item.icon;
            const label = t(`nav.${item.id}`);
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton isActive={active} onClick={() => navigate(item.href)} tooltip={label}>
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{label}</span>
                  {item.id === "radar" && (
                    <span className="text-muted-foreground bg-card border-border ml-auto rounded-full border px-[7px] text-xs">
                      {radarCount}
                    </span>
                  )}
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>

        <div className="text-muted-foreground px-2.5 pt-5 pb-2 text-xs font-medium">{t("group.watched")}</div>
        <SidebarMenu className="gap-0.5">
          {WATCH.map((id) => {
            const co = COMPANIES[id];
            const active = pathname === `/workbench/companies/${id}`;
            return (
              <SidebarMenuItem key={id}>
                <SidebarMenuButton
                  size="sm"
                  isActive={active}
                  onClick={() => navigate(`/workbench/companies/${id}`)}
                  tooltip={co.name}
                >
                  <span className="bg-border text-muted-foreground text-2xs flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] font-semibold">
                    {co.initial}
                  </span>
                  <span className="flex-1 truncate text-left">{co.name}</span>
                  <span
                    className={cn("h-1.5 w-1.5 shrink-0 rounded-full", id === "c8" ? "bg-destructive" : "bg-success")}
                  />
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </div>
      </ScrollArea>
    </ModuleSidebar>
  );
}
