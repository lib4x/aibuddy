import { ArrowUpRight, Check, ExternalLink, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Company, Signal } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";
import { useConfirmCompany, useRejectCompany, useReviewQueue } from "@/hooks/queries/use-workbench";

import { WorkbenchHeader } from "./components/workbench-header";
import type { SigKey } from "./data";
import { SIG_TONE } from "./styles";

const BTN = "h-8 cursor-pointer rounded-md px-3 text-xs font-medium disabled:cursor-default disabled:opacity-50";

function CompanyFacts({ c }: { c: Company }) {
  const facts = [
    c.industry,
    c.stage,
    c.district ? `${c.city} · ${c.district}` : c.city,
    c.headcount != null ? `${c.headcount} 人` : null,
    c.foundedYear != null ? `成立于 ${c.foundedYear}` : null,
    c.investors.length ? c.investors.join(" / ") : null,
    c.domain,
    c.unifiedSocialCreditCode,
  ].filter(Boolean);
  return (
    <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {facts.map((f, i) => (
        <span key={i}>{f}</span>
      ))}
    </div>
  );
}

function SignalRow({ s }: { s: Signal }) {
  const { t } = useTranslation("workbench");
  const url = s.provenance.sourceUrl;
  return (
    <div className="border-muted rounded-md border px-3 py-2">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <span className={cn("text-2xs rounded-full px-2 py-0.5 font-medium", SIG_TONE[s.type as SigKey])}>
          {t(`sig.${s.type}`)}
        </span>
        <span className="text-foreground flex-1 text-sm">{s.title}</span>
        <span className="text-muted-foreground text-2xs">{s.occurredAt}</span>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
        <span>{s.provenance.source}</span>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-primary inline-flex items-center gap-0.5 hover:underline"
          >
            <ExternalLink className="h-3 w-3" />
            {t("review.sourceLink")}
          </a>
        )}
      </div>
      {s.provenance.evidence && (
        <div className="text-muted-foreground/80 mt-1 text-xs leading-relaxed text-pretty">
          「{s.provenance.evidence}」
        </div>
      )}
    </div>
  );
}

/** 工作台 · 待复核队列 —— auto 建档公司的人工把关(确认 / 拒绝) */
export function ReviewPage() {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const { data: items = [], isLoading } = useReviewQueue();
  const confirm = useConfirmCompany();
  const reject = useRejectCompany();

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("review.title") }]} />
      <ScrollArea className="h-full w-full">
        <div className="px-7 pt-6 pb-18">
          <div className="mb-1.5 text-2xl font-semibold tracking-tight">{t("review.title")}</div>
          <div className="text-muted-foreground mb-5 text-sm">{t("review.summary", { count: items.length })}</div>

          {isLoading ? (
            <div className="text-muted-foreground py-12 text-center text-sm">{t("common.loading")}</div>
          ) : items.length === 0 ? (
            <div className="bg-card border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
              {t("review.empty")}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {items.map(({ company, signals }) => {
                const acting =
                  (confirm.isPending && confirm.variables === company.id) ||
                  (reject.isPending && reject.variables === company.id);
                return (
                  <div key={company.id} className="bg-card border-border rounded-xl border p-4">
                    <div className="mb-2 flex flex-wrap items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => navigate(`/workbench/companies/${company.id}`)}
                            className="group text-foreground inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-lg font-semibold tracking-tight underline-offset-2 hover:underline"
                          >
                            {company.name}
                            <ArrowUpRight className="text-muted-foreground group-hover:text-foreground h-4 w-4" />
                          </button>
                          <span className="text-warning bg-warning/10 text-2xs rounded-full px-2 py-0.5 font-medium">
                            {t("review.needsReview")}
                          </span>
                        </div>
                        <CompanyFacts c={company} />
                        {company.description && (
                          <div className="text-muted-foreground mt-1.5 text-sm leading-relaxed text-pretty">
                            {company.description}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          disabled={acting}
                          onClick={() => confirm.mutate(company.id)}
                          className={cn(BTN, "bg-primary text-primary-foreground inline-flex items-center gap-1")}
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t("review.confirm")}
                        </button>
                        <button
                          type="button"
                          disabled={acting}
                          onClick={() => reject.mutate(company.id)}
                          className={cn(
                            BTN,
                            "bg-card text-destructive border-border inline-flex items-center gap-1 border",
                          )}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("review.reject")}
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
                        {t("review.evidence")}
                      </div>
                      {signals.map((s) => (
                        <SignalRow key={s.id} s={s} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
