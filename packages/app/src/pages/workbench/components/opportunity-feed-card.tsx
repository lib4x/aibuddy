import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import type { OppVM } from "@/pages/workbench/lib/opportunity-vm";

/**
 * 信息流卡片 —— 设计稿 isFeed 分支逐行对应。
 * 左侧企业与信号，右侧评分栏（三维拆解 + 认领）；右栏宽度按英文文案留足，避免标签 / 按钮溢出换行。
 */
export function OpportunityFeedCard({ vm, onClaim }: { vm: OppVM; onClaim: (vm: OppVM) => void }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const openCompany = () => navigate(`/workbench/companies/${vm.coId}`);

  return (
    <div className={vm.cardClass}>
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start">
        <div className="flex min-w-0 flex-1 gap-3.5">
        <div className={vm.logoClass}>{vm.initial}</div>

        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{vm.company}</span>
            <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">{vm.industry}</span>
            <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">{vm.stage}</span>
            <span className="text-muted-foreground text-xs">{vm.meta}</span>
          </div>

          <div className="mb-1.5 flex items-center gap-2">
            <span className={vm.sigBadgeClass}>{vm.sigLabel}</span>
            <span className="text-muted-foreground text-xs">{vm.sourceLine}</span>
          </div>

          <div className="mb-1.5 text-sm font-medium leading-normal text-pretty">{vm.title}</div>

          {vm.showSummary && (
            <div className="text-muted-foreground mb-2.5 text-sm leading-relaxed text-pretty">{vm.summary}</div>
          )}

          {vm.showFull && (
            <div className="bg-background border-muted mb-2.5 grid grid-cols-2 gap-3 rounded-md border p-3">
              <div>
                <div className="text-muted-foreground mb-1.5 text-xs">{t("feed.employerProfile")}</div>
                <div className="flex flex-wrap gap-1.5">
                  {vm.culture.map((tag) => (
                    <span
                      key={tag}
                      className="text-foreground border-border bg-card rounded-full border px-2 py-0.5 text-xs"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground mb-1.5 text-xs">{t("feed.decisionChain")}</div>
                <div className="text-muted-foreground text-xs leading-relaxed">{vm.decision}</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground text-xs">{t("feed.deliverableRoles")}</span>
            {vm.jobs.map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => navigate(`/workbench/jobs/${j.id}`)}
                className="text-foreground bg-card border-border cursor-pointer rounded-full border px-2.5 py-1 text-xs"
              >
                {j.name}
              </button>
            ))}
            <span className="text-muted-foreground ml-0.5 text-xs">· {vm.fee}</span>
          </div>
        </div>
        </div>

        <div className="border-muted w-full shrink-0 border-t pt-3.5 sm:w-50 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
          <div className="mb-2.5 flex items-baseline gap-1.5">
            <span className={vm.scoreClass}>{vm.score}</span>
            <span className="text-muted-foreground text-xs">{t("score.label")}</span>
            <span className={vm.prioClass}>{vm.priority}</span>
          </div>

          {vm.bars.map((b) => (
            <div key={b.labelKey} className="mb-1.5 flex items-center gap-2">
              <span className="text-muted-foreground w-16 shrink-0 truncate text-xs">{t(`bars.${b.labelKey}`)}</span>
              <span className="bg-muted h-1 flex-1 overflow-hidden rounded-full">
                <span className={cn("block h-full rounded-full", b.fillClass)} style={{ width: b.value + "%" }} />
              </span>
              <span className="text-muted-foreground w-6 text-right text-xs tabular-nums">{b.value}</span>
            </div>
          ))}

          <div className="mt-3 flex gap-1.5">
            <button type="button" onClick={() => onClaim(vm)} className={vm.claimClass}>
              {vm.claimed ? t("claim.claimed") : t("claim.action")}
            </button>
            <button
              type="button"
              onClick={openCompany}
              className="text-foreground bg-card border-border h-7.5 flex-1 cursor-pointer rounded-md border px-2 text-xs font-medium whitespace-nowrap"
            >
              {t("common.company360")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
