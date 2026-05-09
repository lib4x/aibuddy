"use client";

import type { ReactNode } from "react";
import {
  Building2,
  Calendar,
  DollarSign,
  ExternalLink,
  FileText,
  Globe,
  MapPin,
  TrendingUp,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { SearchCompaniesOutput, SearchCompaniesResult } from "@zapvol/common/tools/exa-search.tool";

import { ToolActivityCard, ToolActivityChip } from "@/components/ai-elements/tool-activity-card";
import {
  ToolBarHeader,
  ToolHeaderSearch,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

// ── Helpers ──

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

function formatNumber(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

// ── Stat Card ──

function StatCard({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="bg-muted/50 flex flex-col gap-0.5 rounded-lg px-2.5 py-1.5">
      <div className="text-muted-foreground flex items-center gap-1 text-[10px]">
        {icon}
        {label}
      </div>
      <span className="text-foreground text-xs font-semibold">{value}</span>
    </div>
  );
}

// ── Company Result Item ──

function CompanyResultItem({ result }: { result: SearchCompaniesResult }) {
  const company = result.company;

  const stats: { icon: ReactNode; label: string; value: string }[] = [];
  if (company?.workforce?.total != null)
    stats.push({
      icon: <Users className="size-2.5" />,
      label: "Employees",
      value: formatNumber(company.workforce.total),
    });
  if (company?.financials?.fundingTotal != null)
    stats.push({
      icon: <DollarSign className="size-2.5" />,
      label: "Funding",
      value: `$${formatNumber(company.financials.fundingTotal)}`,
    });
  if (company?.headquarters?.city)
    stats.push({
      icon: <MapPin className="size-2.5" />,
      label: "HQ",
      value: `${company.headquarters.city}${company.headquarters.country ? `, ${company.headquarters.country}` : ""}`,
    });
  if (company?.webTraffic?.visitsMonthly != null)
    stats.push({
      icon: <TrendingUp className="size-2.5" />,
      label: "Monthly visits",
      value: formatNumber(company.webTraffic.visitsMonthly),
    });

  return (
    <div className="hover:bg-muted/30 rounded-lg border px-3.5 py-3 transition-colors">
      <div className="flex gap-3">
        {/* Company icon */}
        <Avatar size="default" className="mt-0.5 shrink-0">
          <AvatarFallback className="bg-blue-500/10 text-xs text-blue-600 dark:text-blue-400">
            {company?.name ? getInitials(company.name) : <Building2 className="size-4" />}
          </AvatarFallback>
        </Avatar>

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Name + Founded + Link */}
          <div className="flex items-center gap-1.5">
            <a
              href={result.url}
              target="_blank"
              rel="noreferrer"
              className="text-foreground truncate text-sm font-semibold hover:underline"
            >
              {company?.name || result.title}
            </a>
            {company?.foundedYear && (
              <Badge variant="outline" className="text-muted-foreground h-4.5 gap-0.5 px-1.5 text-[10px] font-normal">
                <Calendar className="size-2.5" />
                {company.foundedYear}
              </Badge>
            )}
            <ExternalLink className="text-muted-foreground/40 size-3 shrink-0" />
          </div>

          {/* Description */}
          {company?.description && (
            <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">{company.description}</p>
          )}

          {/* Stats grid */}
          {stats.length > 0 && (
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {stats.map((s, i) => (
                <StatCard key={i} icon={s.icon} label={s.label} value={s.value} />
              ))}
            </div>
          )}

          {/* Latest funding round */}
          {company?.financials?.fundingLatestRound && (
            <div className="mt-2">
              <Badge variant="secondary" className="h-5 gap-1 px-2 text-[10px] font-normal">
                <DollarSign className="size-2.5" />
                {company.financials.fundingLatestRound.name || "Latest Round"}
                {company.financials.fundingLatestRound.amount != null &&
                  ` · $${formatNumber(company.financials.fundingLatestRound.amount)}`}
                {company.financials.fundingLatestRound.date && ` · ${company.financials.fundingLatestRound.date}`}
              </Badge>
            </div>
          )}

          {/* Fallback summary when no company entity */}
          {!company?.description && result.summary && (
            <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-[11px] leading-relaxed">{result.summary}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Loading Skeleton ──

function CompanySearchSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-3">
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex gap-3 rounded-lg border px-3.5 py-3">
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
  const input = part.input as { query?: string } | undefined;
  const output = (part.state === "output-available" ? part.output : null) as SearchCompaniesOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderSearch
          query={input?.query}
          placeholder="Searching companies..."
          icon={<Building2 className="size-3.5" />}
        />
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <CompanySearchSkeleton />
        ) : output ? (
          output.results && output.results.length > 0 ? (
            <div className="flex flex-col gap-2 p-3">
              {output.results.map((result, i) => (
                <CompanyResultItem key={i} result={result} />
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground py-12 text-center text-sm">No results found</div>
          )
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Search failed
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {output?.results && (
            <span className="flex items-center gap-1">
              <Building2 className="size-3" />
              {output.results.length} companies
            </span>
          )}
          {!output && <span>Loading...</span>}
        </div>
        <span className="flex items-center gap-1">
          <Globe className="size-3" />
          Exa
        </span>
      </ToolStatusBar>
    </ToolRoot>
  );
}

// ── Inline Component (T2 ToolActivityCard) ──

export function SearchCompaniesInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("common");
  const input = part.input as { query?: string } | undefined;
  const output = part.output as SearchCompaniesOutput | undefined;
  const query = input?.query;
  const results = output?.results ?? [];

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.search.error", { defaultValue: "Search failed" })
    : isLoading
      ? t("tools.search.searching", { defaultValue: "Searching…" })
      : results.length > 0
        ? t("tools.search.foundCompanies", { count: results.length, defaultValue: "{{count}} companies" })
        : t("tools.search.noResults", { defaultValue: "No results" });

  return (
    <ToolActivityCard
      part={part}
      icon={<Building2 className="size-3.5" />}
      tone="primary"
      actionLabel={t("tools.search.companies", { defaultValue: "Company search" })}
      primary={query ? `“${query}”` : undefined}
      secondary={secondary}
      pills={
        !isLoading && !isError && results.length > 0
          ? results.slice(0, 3).map((r, i) => (
              <ToolActivityChip
                key={i}
                label={
                  (r as unknown as { company?: { name?: string }; title?: string }).company?.name ??
                  (r as unknown as { title?: string }).title ??
                  "—"
                }
              />
            ))
          : undefined
      }
    />
  );
}
