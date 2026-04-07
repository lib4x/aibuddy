"use client";

import { ArrowLeft, ArrowRight, Clock, ExternalLink, FileText, Globe, Search, Sparkles } from "lucide-react";

import type { ToolComponentProps, ToolInlineComponentProps } from "@zapvol/common";
import type { TavilySearchInput, TavilySearchOutput } from "@zapvol/common/tools/tavily-search.tool";

import { ToolInlineComponent } from "@/components/ai-elements/tool-inline";
import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "@/components/ai-elements/tool-view";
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
        <div className="text-muted-foreground/30 flex items-center gap-0.5">
          <ArrowLeft className="size-3.5" />
          <ArrowRight className="size-3.5" />
        </div>
        <div className="bg-background flex min-w-0 flex-1 items-center gap-2 rounded-full border px-3 py-1">
          <Search className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 truncate text-xs">{input?.query || "Searching..."}</span>
        </div>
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

// ── Inline Component (unchanged) ──

export const TavilySearchInline = ({ part, isSelected }: ToolInlineComponentProps) => {
  const input = part.input as TavilySearchInput | undefined;
  const query = input?.query ?? "";

  const descriptionByState = (() => {
    switch (part.state) {
      case "input-streaming":
        return query ? `寻找关于 "${query}"` : "正在准备搜索...";
      case "input-available":
      case "approval-requested":
      case "approval-responded":
        return query ? `即将搜索 "${query}"` : "即将搜索...";
      case "output-available": {
        const output = part.output as TavilySearchOutput | undefined;
        const count = output?.results?.length;
        return query ? (count != null ? `搜索了 "${query}" · ${count} 个结果` : `搜索了 "${query}"`) : "搜索完成";
      }
      case "output-error":
        return query ? `搜索 "${query}" 失败` : "搜索失败";
      case "output-denied":
        return query ? `搜索 "${query}" 已被拒绝` : "拒绝搜索";
      default:
        return query ? `搜索 "${query}"` : "等待中";
    }
  })();

  return (
    <ToolInlineComponent
      part={part}
      icon={<Search className="size-4" />}
      title="Tavily 搜索"
      description={descriptionByState}
      isSelected={isSelected}
    />
  );
};
