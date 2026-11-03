"use client";

import type { ReactNode } from "react";
import { useState } from "react";
import { Building2, Calendar, DollarSign, MapPin, TrendingUp, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@aibuddy/common";
import type { SearchCompaniesOutput, SearchCompaniesResult } from "@aibuddy/common/tools/exa-search.tool";

import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import {
  DetailMetaFooter,
  DetailSection,
  formatNumber,
  getInitials,
  HighlightsSection,
  SummaryText,
} from "@/tools/components/exa-shared";

// ── Stat Card ──

function StatCard({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="bg-muted/50 flex flex-col gap-0.5 rounded-lg px-2.5 py-1.5">
      <div className="text-muted-foreground text-2xs flex items-center gap-1">
        {icon}
        {label}
      </div>
      <span className="text-foreground text-xs font-semibold">{value}</span>
    </div>
  );
}

/** Builds the stat grid shared by the compact item and detail sheet. */
function buildStats(
  company: SearchCompaniesResult["company"],
  t: ReturnType<typeof useTranslation>["t"],
): { icon: ReactNode; label: string; value: string }[] {
  const stats: { icon: ReactNode; label: string; value: string }[] = [];
  if (company?.workforce?.total != null)
    stats.push({
      icon: <Users className="size-2.5" />,
      label: t("tools.search.employees", { defaultValue: "Employees" }),
      value: formatNumber(company.workforce.total),
    });
  if (company?.financials?.revenueAnnual != null)
    stats.push({
      icon: <DollarSign className="size-2.5" />,
      label: t("tools.search.annualRevenue", { defaultValue: "Annual revenue" }),
      value: `$${formatNumber(company.financials.revenueAnnual)}`,
    });
  if (company?.financials?.fundingTotal != null)
    stats.push({
      icon: <DollarSign className="size-2.5" />,
      label: t("tools.search.totalFunding", { defaultValue: "Total funding" }),
      value: `$${formatNumber(company.financials.fundingTotal)}`,
    });
  if (company?.webTraffic?.visitsMonthly != null)
    stats.push({
      icon: <TrendingUp className="size-2.5" />,
      label: t("tools.search.monthlyVisits", { defaultValue: "Monthly visits" }),
      value: formatNumber(company.webTraffic.visitsMonthly),
    });
  return stats;
}

/** Full "City, Country" (address + postal shown in detail sheet only). */
function formatHqShort(hq: NonNullable<SearchCompaniesResult["company"]>["headquarters"]): string | undefined {
  if (!hq?.city) return undefined;
  return `${hq.city}${hq.country ? `, ${hq.country}` : ""}`;
}

function formatHqFull(hq: NonNullable<SearchCompaniesResult["company"]>["headquarters"]): string | undefined {
  if (!hq) return undefined;
  const parts = [hq.address, hq.city, hq.postalCode, hq.country].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

// ── Detail sheet ──

function CompanyDetailSheet({
  result,
  open,
  onOpenChange,
}: {
  result: SearchCompaniesResult | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("common");
  const company = result?.company;
  const stats = buildStats(company, t);
  const hqFull = formatHqFull(company?.headquarters);
  const latest = company?.financials?.fundingLatestRound;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" variant="island">
        {result && (
          <>
            <SheetHeader>
              <div className="flex items-start gap-3 pr-6">
                <Avatar size="lg" className="shrink-0">
                  <AvatarFallback className="bg-muted text-muted-foreground text-sm">
                    {company?.name ? getInitials(company.name) : <Building2 className="size-5" />}
                  </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <SheetTitle className="truncate text-base">{company?.name || result.title}</SheetTitle>
                  {company?.foundedYear && (
                    <Badge
                      variant="outline"
                      className="text-muted-foreground text-2xs h-4.5 gap-0.5 px-1.5 font-normal"
                    >
                      <Calendar className="size-2.5" />
                      {company.foundedYear}
                    </Badge>
                  )}
                </div>
              </div>
            </SheetHeader>

            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-4 p-4">
                {company?.description && (
                  <DetailSection title={t("tools.search.description", { defaultValue: "Description" })}>
                    <SummaryText text={company.description} />
                  </DetailSection>
                )}

                {stats.length > 0 && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {stats.map((s, i) => (
                      <StatCard key={i} icon={s.icon} label={s.label} value={s.value} />
                    ))}
                  </div>
                )}

                {hqFull && (
                  <DetailSection title={t("tools.search.headquarters", { defaultValue: "Headquarters" })}>
                    <p className="text-foreground/80 flex items-start gap-1.5 text-xs">
                      <MapPin className="text-muted-foreground mt-0.5 size-3 shrink-0" />
                      {hqFull}
                    </p>
                  </DetailSection>
                )}

                {latest && (
                  <DetailSection title={t("tools.search.latestRound", { defaultValue: "Latest round" })}>
                    <Badge variant="secondary" className="text-2xs h-5 gap-1 px-2 font-normal">
                      <DollarSign className="size-2.5" />
                      {latest.name || t("tools.search.latestRound", { defaultValue: "Latest round" })}
                      {latest.amount != null && ` · $${formatNumber(latest.amount)}`}
                      {latest.date && ` · ${latest.date}`}
                    </Badge>
                  </DetailSection>
                )}

                {result.summary && (
                  <DetailSection title={t("tools.search.summary", { defaultValue: "Summary" })}>
                    <SummaryText text={result.summary} />
                  </DetailSection>
                )}

                {result.highlights && result.highlights.length > 0 && (
                  <HighlightsSection
                    highlights={result.highlights}
                    title={t("tools.search.highlights", { defaultValue: "Highlights" })}
                  />
                )}
              </div>
            </ScrollArea>

            <SheetFooter className="bg-muted/25">
              <DetailMetaFooter
                url={result.url}
                source={company ? "exa" : undefined}
                publishedDate={result.publishedDate}
                author={result.author}
                openLabel={t("tools.search.viewSource", { defaultValue: "View original" })}
              />
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── Company Result Item (compact, clickable) ──

function CompanyResultItem({ result, onSelect }: { result: SearchCompaniesResult; onSelect: () => void }) {
  const { t } = useTranslation("common");
  const company = result.company;
  const stats = buildStats(company, t).slice(0, 4);
  const hqShort = formatHqShort(company?.headquarters);
  const latest = company?.financials?.fundingLatestRound;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="hover:bg-muted/50 w-full rounded-md px-2 py-2.5 text-left transition-colors"
    >
      <div className="flex gap-3">
        {/* Company icon */}
        <Avatar size="default" className="mt-0.5 shrink-0">
          <AvatarFallback className="bg-muted text-muted-foreground text-xs">
            {company?.name ? getInitials(company.name) : <Building2 className="size-4" />}
          </AvatarFallback>
        </Avatar>

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Name + Founded */}
          <div className="flex items-center gap-1.5">
            <span className="text-foreground truncate text-sm font-semibold">{company?.name || result.title}</span>
            {company?.foundedYear && (
              <Badge variant="outline" className="text-muted-foreground text-2xs h-4.5 gap-0.5 px-1.5 font-normal">
                <Calendar className="size-2.5" />
                {company.foundedYear}
              </Badge>
            )}
          </div>

          {/* Description */}
          {company?.description && (
            <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">{company.description}</p>
          )}

          {/* Stats grid — compact view shows HQ short instead of full address */}
          {stats.length > 0 && (
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {stats.slice(0, 3).map((s, i) => (
                <StatCard key={i} icon={s.icon} label={s.label} value={s.value} />
              ))}
              {hqShort && (
                <StatCard
                  icon={<MapPin className="size-2.5" />}
                  label={t("tools.search.headquarters", { defaultValue: "Headquarters" })}
                  value={hqShort}
                />
              )}
            </div>
          )}

          {/* Latest funding round */}
          {latest && (
            <div className="mt-2">
              <Badge variant="secondary" className="text-2xs h-5 gap-1 px-2 font-normal">
                <DollarSign className="size-2.5" />
                {latest.name || t("tools.search.latestRound", { defaultValue: "Latest round" })}
                {latest.amount != null && ` · $${formatNumber(latest.amount)}`}
                {latest.date && ` · ${latest.date}`}
              </Badge>
            </div>
          )}

          {/* Fallback summary when no company entity */}
          {!company?.description && result.summary && (
            <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-xs leading-relaxed">{result.summary}</p>
          )}
        </div>
      </div>
    </button>
  );
}

// ── Loading Skeleton ──

function CompanySearchSkeleton() {
  return (
    <div>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex gap-3 px-2 py-2.5">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-12 rounded-full" />
            </div>
            <Skeleton className="h-3 w-full" />
            <div className="grid grid-cols-2 gap-1.5">
              <Skeleton className="h-10 rounded-lg" />
              <Skeleton className="h-10 rounded-lg" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main Component ──

export function SearchCompaniesComponent({ part }: ToolComponentProps<SearchCompaniesOutput>) {
  const { t } = useTranslation("common");
  const [selected, setSelected] = useState<SearchCompaniesResult | null>(null);
  const input = part.input as { query?: string } | undefined;
  const output = (part.state === "output-available" ? part.output : null) as SearchCompaniesOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  const query = input?.query;
  const verb = t("tools.search.companies", { defaultValue: "Company search" });
  const count = output?.results?.length;
  const primary = isLoading
    ? query
      ? `${verb} · ${query}`
      : t("tools.search.searching", { defaultValue: "Searching…" })
    : buildVerbWithTarget(verb, query);
  const secondary =
    !isLoading && count != null
      ? t("tools.search.foundCompanies", { count, defaultValue: "{{count}} companies" })
      : undefined;

  return (
    <>
      <CollapsibleToolLine
        part={part}
        icon={<Building2 className="size-3.5" />}
        primary={primary}
        secondary={secondary}
      >
        {isLoading ? (
          <CompanySearchSkeleton />
        ) : output ? (
          output.results && output.results.length > 0 ? (
            <div>
              {output.results.map((result, i) => (
                <CompanyResultItem key={i} result={result} onSelect={() => setSelected(result)} />
              ))}
            </div>
          ) : null // 0 结果 → 折叠行「0 companies」自述,不展开
        ) : part.state === "output-error" ? (
          <ToolErrorEmpty part={part} title={t("tools.search.error", { defaultValue: "Search failed" })} />
        ) : null}
      </CollapsibleToolLine>

      <CompanyDetailSheet result={selected} open={selected != null} onOpenChange={(o) => !o && setSelected(null)} />
    </>
  );
}
