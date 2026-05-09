"use client";

import { Clock, ExternalLink, FileText, Globe, Search, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { TavilySearchInput, TavilySearchOutput } from "@zapvol/common/tools/tavily-search.tool";

import { ToolActivityCard, ToolActivityChip } from "@/components/ai-elements/tool-activity-card";
import {
  ToolBarHeader,
  ToolHeaderSearch,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

// ── Search Result Item ──

function SearchResultItem({ result, index }: { result: any; index: number }) {
  return (
    <div className="hover:bg-muted/30 border-b px-4 py-2.5 transition-colors last:border-b-0">
      <a
        href={result.url}
        target="_blank"
        rel="noreferrer"
        className="text-primary flex items-center gap-1.5 text-sm font-medium hover:underline"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {result.favicon ? (
            <img src={result.favicon} alt="" className="size-4 shrink-0 rounded" />
          ) : (
            <Globe className="text-muted-foreground size-4 shrink-0" />
          )}
          <span className="truncate">{result.title}</span>
        </div>
        <ExternalLink className="size-3 shrink-0 opacity-40" />
      </a>
      {result.url && <div className="text-muted-foreground/60 mt-0.5 truncate font-mono text-[11px]">{result.url}</div>}
      <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">{result.content}</p>
      {result.score !== undefined && (
        <span className="text-muted-foreground/50 mt-0.5 inline-block text-[10px]">
          Relevance: {(result.score * 100).toFixed(0)}%
        </span>
      )}
    </div>
  );
}

// ── Main Component ──

export const TavilySearchComponent = ({ part }: ToolComponentProps<TavilySearchOutput>) => {
  const input = part.input as TavilySearchInput | undefined;
  const output = (part.state === "output-available" ? part.output : null) as TavilySearchOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderSearch query={input?.query} icon={<Search className="size-3.5" />} />
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <div className="space-y-4 p-4">
            {/* AI Answer skeleton */}
            <div className="border-primary/20 rounded-lg border p-3">
              <div className="mb-2 flex items-center gap-2">
                <Skeleton className="size-4 rounded-full" />
                <Skeleton className="h-4 w-24" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="mt-1 h-3 w-3/4" />
            </div>
            {/* Results skeleton */}
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-4 w-64" />
                <Skeleton className="h-3 w-48" />
                <Skeleton className="h-3 w-full" />
              </div>
            ))}
          </div>
        ) : output ? (
          <div>
            {/* AI Answer */}
            {output.answer && (
              <div className="border-primary/20 bg-primary/5 mx-4 mt-3 rounded-lg border p-3">
                <div className="flex items-start gap-2">
                  <Sparkles className="text-primary mt-0.5 size-4 shrink-0" />
                  <div className="text-foreground min-w-0 flex-1 text-xs leading-relaxed">
                    {output.answer.split(/\n\n+/).map((para, i) => (
                      <p key={i} className={i > 0 ? "mt-2" : undefined}>
                        {para}
                      </p>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {/* Results */}
            {output.results && output.results.length > 0 ? (
              <div className="mt-2">
                {output.results.map((result: any, i: number) => (
                  <SearchResultItem key={i} result={result} index={i + 1} />
                ))}
              </div>
            ) : (
              <div className="text-muted-foreground py-12 text-center text-sm">No results found</div>
            )}
          </div>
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
          {output?.responseTime && (
            <span className="flex items-center gap-1">
              <Clock className="size-3" />
              {output.responseTime.toFixed(2)}s
            </span>
          )}
          {output?.results && (
            <span className="flex items-center gap-1">
              <FileText className="size-3" />
              {output.results.length} results
            </span>
          )}
          {!output && <span>Loading...</span>}
        </div>
        <span>Tavily Search</span>
      </ToolStatusBar>
    </ToolRoot>
  );
};

// ── Inline Component (T2 ToolActivityCard) ──

export const TavilySearchInline = ({ part }: ToolInlineComponentProps) => {
  const { t } = useTranslation("common");
  const input = part.input as TavilySearchInput | undefined;
  const output = part.output as TavilySearchOutput | undefined;
  const query = input?.query;
  const results = output?.results ?? [];

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.search.error", { defaultValue: "Search failed" })
    : isLoading
      ? t("tools.search.searching", { defaultValue: "Searching…" })
      : results.length > 0
        ? t("tools.search.foundCount", { count: results.length, defaultValue: "{{count}} results" })
        : t("tools.search.noResults", { defaultValue: "No results" });

  return (
    <ToolActivityCard
      part={part}
      icon={<Search className="size-3.5" />}
      tone="primary"
      actionLabel={t("tools.search.web", { defaultValue: "Web search" })}
      primary={query ? `“${query}”` : undefined}
      secondary={secondary}
      pills={
        !isLoading && !isError && results.length > 0
          ? results
              .slice(0, 2)
              .map((r, i) => <ToolActivityChip key={i} label={truncate(r.title ?? r.url ?? "—", 36)} />)
          : undefined
      }
    />
  );
};

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}
