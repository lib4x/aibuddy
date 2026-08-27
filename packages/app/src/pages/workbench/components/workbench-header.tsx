import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { useRouter } from "@/context/router-context";

export interface WorkbenchCrumb {
  label: ReactNode;
  /** 有 `to` 且非末级 → 可点击返回；缺省 → 纯展示（如「企业 360」这类无列表页的分类层级）。 */
  to?: string;
}

/**
 * 工作台内容页头 —— 只承载「面包屑 + 该页快捷操作」。
 *
 * 已移除全局搜索与角色切换：搜索属全局导航、角色切换属「数据大盘」的视角开关，
 * 都不该常驻在每个内容页的页头里。面包屑自动前置模块根「工作台」(→ /workbench)，
 * 页面只传各自的层级尾巴；`right` 放该页专属的快捷功能。
 */
export function WorkbenchHeader({ crumbs = [], right }: { crumbs?: WorkbenchCrumb[]; right?: ReactNode }) {
  const { t } = useTranslation("workbench");
  const { Link } = useRouter();
  const trail: WorkbenchCrumb[] = [{ label: t("group.workbench"), to: "/workbench" }, ...crumbs];

  return (
    <NavPanelHeader
      left={
        <Breadcrumb>
          <BreadcrumbList className="flex-nowrap">
            {trail.map((c, i) => {
              const isLast = i === trail.length - 1;
              return (
                <Fragment key={i}>
                  <BreadcrumbItem className="min-w-0">
                    {isLast ? (
                      <BreadcrumbPage className="truncate font-medium">{c.label}</BreadcrumbPage>
                    ) : c.to ? (
                      <BreadcrumbLink asChild>
                        <Link to={c.to} className="truncate">
                          {c.label}
                        </Link>
                      </BreadcrumbLink>
                    ) : (
                      <span className="truncate">{c.label}</span>
                    )}
                  </BreadcrumbItem>
                  {!isLast && <BreadcrumbSeparator />}
                </Fragment>
              );
            })}
          </BreadcrumbList>
        </Breadcrumb>
      }
      right={right}
    />
  );
}
