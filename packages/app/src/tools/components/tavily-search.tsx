"use client";

import { Globe } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type {
  TavilySearchInput,
  TavilySearchOutput,
  TavilySearchResult,
} from "@zapvol/common/tools/tavily-search.tool";

import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Skeleton } from "@/components/ui/skeleton";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

// ── Helpers ──

/** 取干净域名(去 protocol + www)用作来源标识;解析失败回退原串。 */
function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// ── Source Row ──
// 简化版「引用来源」:一行一条 = favicon + 标题 + 域名,整行可点击新开。
// 不再渲染 SERP 式的正文摘要 / 相关度 —— 那是给 agent 读的原料(引擎),
// operator 只需要「我查了哪几个网页」用于核实(产品/问责)。

function SourceRow({ result }: { result: TavilySearchResult }) {
  const domain = result.url ? hostnameOf(result.url) : undefined;
  return (
    <a
      href={result.url}
      target="_blank"
      rel="noreferrer"
      className="hover:bg-muted/50 flex items-center gap-2 rounded px-2 py-1.5 transition-colors"
    >
      {result.favicon ? (
        <img src={result.favicon} alt="" className="size-4 shrink-0 rounded" />
      ) : (
        <Globe className="text-muted-foreground size-4 shrink-0" />
      )}
      <span className="text-foreground min-w-0 flex-1 truncate text-sm">{result.title}</span>
      {domain && <span className="text-muted-foreground text-2xs shrink-0 truncate font-mono">{domain}</span>}
    </a>
  );
}

// ── Loading Skeleton ──

function TavilySkeleton() {
  return (
    <div className="space-y-2 px-2 py-1.5">
      {/* answer 段落占位 */}
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-3/4" />
      {/* 来源行占位 */}
      <div className="space-y-1.5 pt-1">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="flex items-center gap-2">
            <Skeleton className="size-4 shrink-0 rounded" />
            <Skeleton className="h-3.5 w-48" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Main Component ──

export const TavilySearchComponent = ({ part }: ToolComponentProps<TavilySearchOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as TavilySearchInput | undefined;
  const output = (part.state === "output-available" ? part.output : null) as TavilySearchOutput | null;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  const query = input?.query;
  const verb = t("tools.search.web", { defaultValue: "Web search" });
  const count = output?.results?.length;
  const primary = isLoading
    ? query
      ? `${verb} · ${query}`
      : t("tools.search.searching", { defaultValue: "Searching…" })
    : buildVerbWithTarget(verb, query);
  const secondary =
    !isLoading && count != null
      ? t("tools.search.foundCount", { count, defaultValue: "{{count}} results" })
      : undefined;

  const hasResults = output?.results && output.results.length > 0;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Globe className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {isLoading ? (
        <TavilySkeleton />
      ) : output ? (
        hasResults || output.answer ? (
          <div className="py-1">
            {/* AI answer — 简化为纯 muted 段落(无 Sparkles 卡 / 无 bg 盒),跟 reasoning 同调 */}
            {output.answer && (
              <div className="text-muted-foreground px-2 pb-1 text-xs leading-relaxed">
                {output.answer.split(/\n\n+/).map((para, i) => (
                  <p key={i} className={i > 0 ? "mt-2" : undefined}>
                    {para}
                  </p>
                ))}
              </div>
            )}
            {/* 来源清单 —— 最多 ~5 条(max-h-44 ≈ 5×32px 行 + 4×2px gap = 168px,
                露一点第 6 条做暗示),多了自己滚动。answer 固定常显在上方不滚动,
                所以这里单独截断,不跟外壳形成嵌套滚动条。gap-0.5 给行间轻微间隔。 */}
            {hasResults && (
              <div className="mt-1">
                {output.answer && (
                  <div className="text-muted-foreground text-2xs px-2 pb-0.5 font-medium">
                    {t("tools.search.sources", { defaultValue: "Sources" })}
                  </div>
                )}
                <ScrollAreaShadow viewportClassName="max-h-44 overscroll-contain" scrollBarSize={6}>
                  <div className="flex flex-col gap-0.5 pr-2.5">
                    {output.results!.map((result, i) => (
                      <SourceRow key={i} result={result} />
                    ))}
                  </div>
                </ScrollAreaShadow>
              </div>
            )}
          </div>
        ) : (
          <ToolEmptyResult title={t("tools.search.noResults")} description={t("tools.search.emptyDescription")} />
        )
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.search.error", { defaultValue: "Search failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
