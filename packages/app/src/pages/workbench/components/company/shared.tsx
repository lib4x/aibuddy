import type { ReactNode } from "react";
import { CheckCircle2, CircleDashed, Loader2, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DataStatus } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import type { CompanyVM } from "@/pages/workbench/lib/company-vm";

/** 设计稿的标准白卡 */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("bg-card border-border rounded-lg border p-[18px]", className)}>{children}</div>;
}

export function CardTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <>
      <div className={cn("text-sm font-semibold", sub ? "mb-1" : "mb-3.5")}>{title}</div>
      {sub && <div className="text-muted-foreground mb-3.5 text-xs">{sub}</div>}
    </>
  );
}

/** 采不到数据的占位 —— 卡片正文缺失时统一渲染，语义为「需人工补齐」而非空 */
export function NeedInput({ label }: { label?: string }) {
  const { t } = useTranslation("workbench");
  return (
    <div className="text-muted-foreground/70 border-border flex items-center justify-center gap-1.5 rounded-md border border-dashed py-6 text-xs">
      <CircleDashed className="h-3.5 w-3.5 shrink-0" />
      <span className="text-pretty">{label || t("company.needInput")}</span>
    </div>
  );
}

/**
 * 深度 section（组织/招聘/口碑）的富化状态横幅 —— 解释这块为什么空、是否在填、是否已私域补全,
 * 让 360 上 scout→公开→私域 的进度可读。`pending` / 未知不渲染(mock 企业与未采集不打扰)。
 * 触发动作在页头「私域深挖」按钮,横幅只作说明。
 */
export function SectionState({ status }: { status?: DataStatus }) {
  const { t } = useTranslation("workbench");
  if (status === "enriching") {
    return (
      <div className="text-primary bg-primary/5 border-primary/20 mb-3 flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span className="text-pretty">{t("company.section.enriching")}</span>
      </div>
    );
  }
  if (status === "public_exhausted") {
    return (
      <div className="text-warning bg-warning/10 border-warning/20 mb-3 flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span className="text-pretty">{t("company.section.exhausted")}</span>
      </div>
    );
  }
  if (status === "confirmed") {
    return (
      <div className="text-success bg-success/10 text-2xs mb-3 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1">
        <CheckCircle2 className="h-3 w-3 shrink-0" />
        <span>{t("company.section.confirmed")}</span>
      </div>
    );
  }
  return null;
}

/** 横向进度条（部门规模、信号构成、流入流出等共用） */
export function TrackBar({
  pct,
  fillClass = "bg-foreground",
  height = "h-[5px]",
}: {
  pct: number;
  fillClass?: string;
  height?: string;
}) {
  return (
    <span className={cn("bg-muted block overflow-hidden rounded-full", height)}>
      <span className={cn("block h-full rounded-full", fillClass)} style={{ width: pct + "%" }} />
    </span>
  );
}

export function CultureCard({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  return (
    <Card>
      <CardTitle title={t("company.culture.title")} sub={t("company.culture.sub")} />
      <div className="flex flex-col gap-3">
        {co.culture.map((c) => (
          <div key={c.dim}>
            <div className="mb-[5px] flex items-center gap-2">
              <span className="text-muted-foreground w-14 shrink-0 text-xs">{c.dim}</span>
              <span className="text-foreground text-xs font-medium">{c.tag}</span>
              <div className="flex-1" />
              <span className="text-muted-foreground text-2xs">{t("company.confidence", { level: c.conf })}</span>
            </div>
            <div className="text-muted-foreground pl-16 text-xs leading-relaxed">{c.evidence}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function JobsCard({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  return (
    <Card>
      <CardTitle title={t("company.openJobs")} />
      {co.jobs.length === 0 && <NeedInput />}
      <div className="flex flex-col gap-2.5">
        {co.jobs.map((j) => (
          <button
            key={j.id}
            type="button"
            onClick={() => navigate(`/workbench/jobs/${j.id}`)}
            className="bg-card border-border w-full cursor-pointer rounded-md border px-3 py-2.5 text-left"
          >
            <div className="mb-1 flex items-center gap-2">
              <span className="flex-1 text-sm font-medium">{j.title}</span>
              <span className="text-muted-foreground bg-muted text-2xs rounded-full px-[7px] py-0.5">{j.fit}</span>
            </div>
            <div className="text-muted-foreground text-xs">{j.meta}</div>
          </button>
        ))}
      </div>
    </Card>
  );
}

export function PeopleCard({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  return (
    <Card>
      <CardTitle title={t("company.orgChain")} />
      <div className="flex flex-col gap-2.5">
        {co.people.map((p) => (
          <div key={p.name} className="flex items-center gap-2.5">
            <span className="bg-muted text-muted-foreground text-2xs flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full font-semibold">
              {p.initial}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium">{p.name}</div>
              <div className="text-muted-foreground text-xs">{p.role}</div>
            </div>
            <span className={p.tagClass}>{p.tag}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function HistoryCard({ co, className }: { co: CompanyVM; className?: string }) {
  const { t } = useTranslation("workbench");
  return (
    <Card className={className}>
      <CardTitle title={t("company.history")} />
      <div className="flex flex-col gap-2.5">
        {co.history.map((h) => (
          <div key={h.date + h.text} className="flex items-center gap-2.5 text-xs">
            <span className="text-muted-foreground w-15 shrink-0">{h.date}</span>
            <span className="text-foreground flex-1">{h.text}</span>
            <span className={h.tagClass}>{h.tag}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** 完整信号时间轴（概览「时间轴优先」与「信号时间轴」标签页共用） */
export function TimelineCard({ co, title }: { co: CompanyVM; title: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  return (
    <Card className="p-5">
      <div className="mb-4.5 flex items-center gap-2.5">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-muted-foreground text-xs">{co.timelineHint}</span>
      </div>
      {co.timeline.length === 0 && <NeedInput label={t("company.signalsEmpty")} />}
      {co.timeline.map((t) => (
        <div key={t.date + t.title} className="grid grid-cols-[76px_20px_1fr]">
          <div className="text-muted-foreground pt-0.5 text-xs tabular-nums">{t.date}</div>
          <div className="flex flex-col items-center">
            <span className={cn("mt-[5px] h-2 w-2 shrink-0 rounded-full", t.dotClass)} />
            <span className="bg-border w-px flex-1" />
          </div>
          <div className="pb-5.5 pl-3.5">
            <div className="mb-[5px] flex items-center gap-2">
              <span className={t.badgeClass}>{t.type}</span>
              <span className="text-muted-foreground text-xs">{t.source}</span>
              <span
                className={cn(
                  "text-2xs rounded-full border px-1.5 py-px",
                  t.impactReverse ? "text-destructive border-destructive/30" : "text-muted-foreground border-border",
                )}
              >
                {t.impact}
              </span>
            </div>
            <div className="mb-1 text-sm leading-snug font-medium text-pretty">{t.title}</div>
            <div className="text-muted-foreground text-sm leading-relaxed text-pretty">{t.body}</div>
            {t.jobs.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {t.jobs.map((j) => (
                  <button
                    key={j.name}
                    type="button"
                    onClick={() => navigate(`/workbench/jobs/${j.id}`)}
                    className="text-foreground bg-background border-border cursor-pointer rounded-full border px-[9px] py-[3px] text-xs"
                  >
                    {j.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ))}
    </Card>
  );
}
