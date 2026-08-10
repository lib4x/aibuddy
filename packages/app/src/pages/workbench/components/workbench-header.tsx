import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { cn } from "@/lib/utils";
import { ROLES, type RoleKey } from "@/pages/workbench/data";
import { useWorkbenchUIStore } from "@/pages/workbench/store/workbench-store";

const ROLE_ORDER: RoleKey[] = ["bd", "lead", "deliver", "exec"];

function pillClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-full border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}

/**
 * 工作台页头 —— 设计稿顶栏里属于业务的两件东西（全局搜索、角色切换）
 * 放进 aibuddy 的 NavPanelHeader；品牌、头像由应用外壳提供，不重复。
 */
export function WorkbenchHeader({ title, right }: { title: ReactNode; right?: ReactNode }) {
  const { t } = useTranslation("workbench");
  const q = useWorkbenchUIStore((s) => s.q);
  const setQ = useWorkbenchUIStore((s) => s.setQ);
  const role = useWorkbenchUIStore((s) => s.role);
  const setRole = useWorkbenchUIStore((s) => s.setRole);

  return (
    <NavPanelHeader
      left={
        <>
          <span className="shrink-0 text-sm font-semibold">{title}</span>
          <div className="bg-muted flex h-8 max-w-[420px] flex-1 items-center gap-2 rounded-md border border-transparent px-3">
            <svg
              className="text-muted-foreground"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("header.searchPlaceholder")}
              className="text-foreground flex-1 border-none bg-transparent text-sm outline-none"
            />
          </div>
        </>
      }
      right={
        <>
          {right}
          <div className="bg-muted flex items-center gap-0.5 rounded-full p-[3px]">
            {ROLE_ORDER.map((k) => (
              <button key={k} type="button" onClick={() => setRole(k)} className={pillClass(role === k)}>
                {ROLES[k].label}
              </button>
            ))}
          </div>
        </>
      }
    />
  );
}
