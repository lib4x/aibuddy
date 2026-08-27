import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import type { OppVM } from "@/pages/workbench/lib/opportunity-vm";

/**
 * 商机信息流卡片 —— 左侧「头像 + 公司(唯一标题) → 信号/融资标签 → 商机钩子 → 工商网格 →
 * 计数链接」,右侧评分栏(综合分 + 三维拆解 + 认领/360),竖分隔线只随内容高度。窄屏评分栏落到下方。
 */
export function OpportunityFeedCard({ vm, onClaim }: { vm: OppVM; onClaim: (vm: OppVM) => void }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const openCompany = () => navigate(`/workbench/companies/${vm.coId}`);
  // 工商-ish 事实网格(借鉴设计稿)—— [i18n key, 值],只列有值的字段。
  const facts: [string, string][] = [
    vm.parent ? ["feed.fact.group", vm.parent] : null,
    vm.size ? ["feed.fact.size", vm.size] : null,
    vm.industry ? ["feed.fact.industry", vm.industry] : null,
    vm.city ? ["feed.fact.city", vm.city] : null,
    vm.founded ? ["feed.fact.founded", vm.founded] : null,
    vm.investors ? ["feed.fact.investors", vm.investors] : null,
  ].filter((x): x is [string, string] => x !== null);

  return (
    <div className={vm.cardClass}>
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start">
        {/* ── 左:头像 + 公司(唯一标题) → 标签 → 商机钩子 → 工商网格 → 计数链接 ── */}
        <div className="flex min-w-0 flex-1 gap-3.5">
          <div className={vm.logoClass}>{vm.initial}</div>
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openCompany}
                className="text-foreground hover:text-primary cursor-pointer border-none bg-transparent p-0 text-[15px] font-semibold"
              >
                {vm.company}
              </button>
              <span className={cn(vm.sigBadgeClass, "inline-flex items-center gap-1.5")}>
                <span className="size-1.5 shrink-0 rounded-full bg-current" />
                {vm.sigLabel}
              </span>
              {vm.stage ? (
                <span className="text-primary bg-primary/10 rounded-full px-2 py-0.5 text-xs font-medium">
                  {vm.stage}
                </span>
              ) : null}
            </div>

            {/* 在招职位 —— 多岗位用 chips + 溢出计数(1 个也清爽);无结构化岗位的商机(高管变动/裁员等)回退摘要 */}
            {vm.jobs.length > 0 ? (
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-muted-foreground shrink-0 text-xs">{t("feed.openRoles")}</span>
                {vm.jobs.slice(0, 3).map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    onClick={() => navigate(`/workbench/companies/${vm.coId}?tab=hiring`)}
                    className="text-foreground/80 border-border bg-card hover:border-foreground/30 cursor-pointer rounded-md border px-2 py-0.5 text-xs"
                  >
                    {j.name}
                  </button>
                ))}
                {vm.jobs.length > 3 ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/workbench/companies/${vm.coId}?tab=hiring`)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer px-1 text-xs"
                  >
                    +{vm.jobs.length - 3}
                  </button>
                ) : null}
              </div>
            ) : vm.summary ? (
              <div className="text-muted-foreground mb-2.5 text-sm leading-relaxed text-pretty">{vm.summary}</div>
            ) : null}

            {/* 工商 fact grid — 集团 / 规模 / 行业 / 城市 / 成立 / 投资方 */}
            {facts.length > 0 ? (
              <div className="mb-2.5 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-3">
                {facts.map(([label, value]) => (
                  <div key={label} className="flex min-w-0 gap-1.5">
                    <span className="text-muted-foreground shrink-0">{t(label)}</span>
                    <span className="text-foreground/90 truncate">{value}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {vm.showFull ? (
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
            ) : null}

            {/* footer count-links (借鉴设计稿的蓝色链接行) + 来源/费率 */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <button
                type="button"
                onClick={openCompany}
                className="text-primary cursor-pointer border-none bg-transparent p-0 hover:underline"
              >
                {t("feed.link.contacts", { count: vm.peopleCount })}
              </button>
              <span className="text-border">|</span>
              <span className="text-muted-foreground">{vm.sourceLine}</span>
              {vm.fee !== "—" ? (
                <>
                  <span className="text-border">|</span>
                  <span className="text-muted-foreground">{vm.fee}</span>
                </>
              ) : null}
            </div>
          </div>
        </div>
        {/* ── 右:评分栏(窄屏移到下方) ── */}
        <div className="border-muted w-full shrink-0 border-t pt-3.5 sm:w-50 sm:border-t-0 sm:border-l sm:pl-4">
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
