import { BarChart3, Briefcase, FileUser, LayoutGrid, Radar, Users, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { filterOpps } from "@/pages/workbench/lib/opportunity-vm";
import { useWorkbenchUIStore } from "@/pages/workbench/store/workbench-store";

import { ModuleSidebar } from "./module-sidebar";

/**
 * 招聘域二级菜单（工作台 drill 面板）—— BD 视角(雷达/看板/人才库/仪表盘) + 求职视角(职位机会/我的简历)。
 *
 * 只放稳定、有限的顶层入口。公司 360 / 职位交付 / 职位详情都是从列表钻入的**详情页**,不进菜单;
 * "我关注的企业"是随用户增长的**数据**(可达 100+),已改为在雷达/人才库用「已关注」筛选查看,不在此平铺。
 * 外层壳（返回行、宽度、背景）由 ModuleSidebar 提供。
 */

// Career (job-seeker) surfaces — same recruiting domain, folded into this menu.
// Detail (`/career/jobs/:id`) is reached by drilling from the job list, so not listed.
const CAREER_ITEMS: { id: string; href: string; icon: LucideIcon; match: (p: string) => boolean }[] = [
  { id: "jobs", href: "/career", icon: Briefcase, match: (p) => p === "/career" || p.startsWith("/career/jobs") },
  { id: "resume", href: "/career/resume", icon: FileUser, match: (p) => p.startsWith("/career/resume") },
];

// Only true top-level surfaces belong in the menu. Company 360 (`/workbench/companies/:id`)
// and role delivery (`/workbench/jobs/:id`) are DETAIL pages — reached by drilling from
// the radar / talent pool, never as a standalone menu entry — so they're not listed here.
const ITEMS: { id: string; href: string; icon: LucideIcon }[] = [
  { id: "radar", href: "/workbench", icon: Radar },
  { id: "board", href: "/workbench/board", icon: LayoutGrid },
  { id: "talents", href: "/workbench/talents", icon: Users },
  { id: "dash", href: "/workbench/dashboard", icon: BarChart3 },
];

export function WorkbenchSidebar({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation("workbench");
  const { t: tMenu } = useTranslation("menu");
  const { t: tCareer } = useTranslation("career");
  const { pathname, navigate } = useRouter();
  const { q, industry, sigs, minScore, fresh } = useWorkbenchUIStore();

  const radarCount = filterOpps({ q, industry, sigs, minScore, fresh }).length;

  const isActive = (id: string, href: string) => {
    if (id === "radar") return pathname === "/workbench";
    return pathname.startsWith(href);
  };

  return (
    <ModuleSidebar title={tMenu("workbench")} onBack={onBack}>
      <ScrollArea className="flex-1">
        <div className="px-2 pt-1">
          {/* 返回行改为「返回应用」后不再承载模块标题，BD 入口需要自己的分组标题（与下方「职途」组对称） */}
          <div className="text-muted-foreground px-2.5 pt-1 pb-2 text-xs font-medium">{t("group.workbench")}</div>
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

          <div className="text-muted-foreground px-2.5 pt-5 pb-2 text-xs font-medium">{tCareer("nav.title")}</div>
          <SidebarMenu className="gap-0.5">
            {CAREER_ITEMS.map((item) => {
              const Icon = item.icon;
              const label = tCareer(`nav.${item.id}`);
              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    isActive={item.match(pathname)}
                    onClick={() => navigate(item.href)}
                    tooltip={label}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{label}</span>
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
