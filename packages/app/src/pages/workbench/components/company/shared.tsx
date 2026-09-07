import { useState, type ReactNode } from "react";
import { Bot, CheckCircle2, ChevronDown, CircleDashed, ExternalLink, Loader2, Lock, UserCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DataStatus, DossierSectionProvenance } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import type { CompanyVM } from "@/pages/workbench/lib/company-vm";

/** 设计稿的标准白卡 */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("card rounded-lg p-[18px]", className)}>{children}</div>;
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
 * 深度 section（组织/招聘/口碑）的补全状态横幅 —— 解释这块为什么空、是否在填、是否已补全,
 * 让 360 上 scout→公开→招聘站 的进度可读。`pending` / 未知不渲染(mock 企业与未采集不打扰)。
 * 触发补齐用各空块的「AI 补齐」或 tab 顶「补齐这块」(都进情报官对话),横幅只作说明。
 */
export function SectionState({ status, provenance }: { status?: DataStatus; provenance?: DossierSectionProvenance }) {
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
        {/* 谁补的 —— section 级溯源:AI 补齐 vs 人工确认(source 悬浮可见)。 */}
        {provenance ? (
          <>
            <span className="opacity-40">·</span>
            {provenance.filledBy === "ai" ? (
              <Bot className="h-3 w-3 shrink-0" />
            ) : (
              <UserCheck className="h-3 w-3 shrink-0" />
            )}
            <span title={provenance.source}>{t(provenance.filledBy === "ai" ? "fill.byAi" : "fill.byHuman")}</span>
          </>
        ) : null}
      </div>
    );
  }
  return null;
}

/** 谁补的 —— 独立小徽标(🤖 AI / 👤 人),source 悬浮可见。SectionState 与 VerdictCard 共用。 */
export function FilledByBadge({ provenance }: { provenance: DossierSectionProvenance }) {
  const { t } = useTranslation("workbench");
  const Icon = provenance.filledBy === "ai" ? Bot : UserCheck;
  return (
    <span
      title={provenance.source || undefined}
      className="text-muted-foreground bg-muted text-2xs inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5"
    >
      <Icon className="h-3 w-3 shrink-0" />
      {t(provenance.filledBy === "ai" ? "fill.byAi" : "fill.byHuman")}
    </span>
  );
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
          <CultureRow key={c.dim} c={c} />
        ))}
      </div>
    </Card>
  );
}

/** 置信度 → 色调:高=绿 · 中=琥珀 · 低=灰。仅在有 confLevel(真实路径)时上色,否则中性。 */
const CONF_TONE: Record<"high" | "medium" | "low", string> = {
  high: "text-success bg-success/10",
  medium: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  low: "text-muted-foreground bg-muted",
};

/**
 * 单条文化维度 —— 两行:第一行是维度名(标签)+ 置信色标签 + 出处开关;第二行是评估内容。
 * 分两行避免维度名较长(如「AI 原生工作方式」)时和内容挤成一行/竖排。出处默认折叠。
 */
function CultureRow({ c }: { c: CompanyVM["culture"][number] }) {
  const { t } = useTranslation("workbench");
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">{c.dim}</span>
        <span
          className={cn(
            "text-2xs shrink-0 rounded-full px-1.5 py-0.5 font-medium",
            c.confLevel ? CONF_TONE[c.confLevel] : "text-muted-foreground bg-muted",
          )}
        >
          {c.conf}
        </span>
        {c.evidence ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-muted-foreground hover:text-foreground text-2xs inline-flex shrink-0 items-center gap-0.5"
            aria-expanded={open}
          >
            {t("company.culture.evidence")}
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
          </button>
        ) : null}
      </div>
      <div className="text-foreground text-sm leading-snug font-medium text-pretty">{c.tag}</div>
      {open && c.evidence ? (
        <div className="text-muted-foreground mt-1.5 text-xs leading-relaxed text-pretty">{c.evidence}</div>
      ) : null}
    </div>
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
  // 外层翻译函数取别名 `tw`,避免被下方 map 的 item 形参 `t` 遮蔽。
  const { t: tw } = useTranslation("workbench");
  const { navigate } = useRouter();
  return (
    <Card className="p-5">
      <div className="mb-4.5 flex items-center gap-2.5">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-muted-foreground text-xs">{co.timelineHint}</span>
      </div>
      {co.timeline.length === 0 && <NeedInput label={tw("company.signalsEmpty")} />}
      {co.timeline.map((t) => (
        <div key={t.date + t.title} className="grid grid-cols-[76px_20px_1fr]">
          <div className="text-muted-foreground pt-0.5 text-xs tabular-nums">{t.date}</div>
          <div className="flex flex-col items-center">
            <span className={cn("mt-[5px] h-2 w-2 shrink-0 rounded-full", t.dotClass)} />
            <span className="bg-border w-px flex-1" />
          </div>
          <div className="pb-5.5 pl-3.5">
            <div className="mb-[5px] flex flex-wrap items-center gap-2">
              <span className={t.badgeClass}>{t.type}</span>
              <span className="text-muted-foreground text-xs">{t.source}</span>
              {t.url ? (
                <a
                  href={t.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary inline-flex items-center gap-0.5 text-xs hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  {tw("company.sourceLink", { defaultValue: "原文" })}
                </a>
              ) : null}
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
                {/* impliedRoles are role labels, not job_posting ids — send to the company 360's 招聘 tab. */}
                {t.jobs.map((j) => (
                  <button
                    key={j.name}
                    type="button"
                    onClick={() => navigate(`/workbench/companies/${co.id}?tab=hiring`)}
                    className="text-foreground bg-background border-border cursor-pointer rounded-full border px-2 py-0.5 text-xs"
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
