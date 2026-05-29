"use client";

import { Clock, ExternalLink, FileText, Globe, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { TavilySearchInput, TavilySearchOutput } from "@zapvol/common/tools/tavily-search.tool";

import {
  ToolBarHeader,
  ToolEmptyResult,
  ToolErrorEmpty,
  ToolHeaderSearch,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

// ── Search Result Item ──

function SearchResultItem({ result, index }: { result: any; index: number }) {
  return (
    <div className="px-4 py-3">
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
      {result.url && <div className="text-muted-foreground/60 text-2xs mt-0.5 truncate font-mono">{result.url}</div>}
      <p className="text-muted-foreground mt-1.5 line-clamp-2 text-xs leading-relaxed">{result.content}</p>
      {result.score !== undefined && (
        <span className="text-muted-foreground/50 text-2xs mt-1 inline-block">
          Relevance: {(result.score * 100).toFixed(0)}%
        </span>
      )}
    </div>
  );
}

// ── Main Component ──

export const TavilySearchComponent = ({ part }: ToolComponentProps<TavilySearchOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as TavilySearchInput | undefined;
  const output = (part.state === "output-available" ? part.output : null) as TavilySearchOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderSearch query={input?.query} />
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <div className="space-y-4 p-4">
            {/* AI Answer skeleton */}
            <div className="bg-muted/30 rounded-lg p-3">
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
              <div className="bg-muted/30 mx-4 mt-3 rounded-lg p-3">
                <div className="flex items-start gap-2">
                  <Sparkles className="text-muted-foreground mt-0.5 size-4 shrink-0" />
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
              <div className="mt-3">
                {output.results.map((result: any, i: number) => (
                  <SearchResultItem key={i} result={result} index={i + 1} />
                ))}
              </div>
            ) : (
              <ToolEmptyResult title={t("tools.search.noResults")} description={t("tools.search.emptyDescription")} />
            )}
          </div>
        ) : part.state === "output-error" ? (
          <ToolErrorEmpty part={part} title="Search failed" />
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
