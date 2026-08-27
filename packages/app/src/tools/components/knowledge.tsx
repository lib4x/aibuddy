"use client";

import { BookOpenText, FileText, TextSearch } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Streamdown } from "streamdown";

import type { ToolComponentProps } from "@aibuddy/common";
import type {
  ReadDocInput,
  ReadDocOutput,
  ReadSectionInput,
  ReadSectionOutput,
  SearchDocsHit,
  SearchDocsInput,
  SearchDocsOutput,
} from "@aibuddy/common/tools/knowledge.tool";

import { getToolStatus } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputCellHeader, OutputMeta, OutputSkeleton } from "@/tools/components/notebook-code";

// 知识库三件套 —— 跟 fs / search 家族同一条 reasoning 行轨道(CollapsibleToolLine):
// 折叠态一行 borderless 旁白(verb · target · count),点击下钻展开详情。
//   read_doc     → 文档提纲(summary + intro + 章节清单)
//   search_docs  → 命中章节(按文档分组,片段 + 锚点)
//   read_section → 一节正文(Streamdown markdown)
// 之前是 toRow-only 的静态行(不可点),现在补上 operator 核实用的下钻层。

// ── read_doc ──
// 折叠行 =「打开文档 · title」;详情 = 提纲:summary/intro(markdown)+ 章节清单
// (按 level 缩进,右侧 token 体量),让 operator 一眼看清 agent 打开的文档结构。

export const ReadDocComponent = ({ part }: ToolComponentProps<ReadDocOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as ReadDocInput | undefined;
  const data = part.output as ReadDocOutput | undefined;
  const { isPending } = getToolStatus(part);

  const title = data?.title ?? input?.document ?? "";
  const primary = isPending
    ? t("tools.knowledge.opening", { defaultValue: "Opening document…" })
    : buildVerbWithTarget(t("tools.knowledge.readDocVerb", { defaultValue: "Open document" }), title, {
        separator: "space",
      });
  const secondary =
    !isPending && data
      ? t("tools.knowledge.sections", { count: data.sections.length, defaultValue: "{{count}} sections" })
      : undefined;

  const hasBody = data && (data.summary || data.intro || data.sections.length > 0);

  return (
    <CollapsibleToolLine
      part={part}
      icon={<BookOpenText className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && hasBody ? (
        <OutputCell header={<OutputCellHeader title={title} />}>
          <div className="px-3 py-2.5">
            {(data.summary || data.intro) && (
              <div className="text-muted-foreground border-border/40 mb-2 border-b pb-2 text-sm">
                <Streamdown>{data.summary ?? data.intro ?? ""}</Streamdown>
              </div>
            )}
            <div className="flex flex-col">
              {data.sections.map((s) => (
                <div
                  key={s.anchor}
                  className="hover:bg-muted/30 flex items-center gap-2 rounded py-1 transition-colors"
                >
                  <span
                    className="text-foreground/85 min-w-0 flex-1 truncate text-xs"
                    style={{ paddingLeft: `${Math.max(0, s.level - 1) * 12}px` }}
                    title={s.title}
                  >
                    {s.title}
                  </span>
                  <span className="text-muted-foreground/50 text-2xs shrink-0 tabular-nums">
                    {t("tools.knowledge.tokens", { count: s.tokens, defaultValue: "{{count}} tok" })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </OutputCell>
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.knowledge.readError", { defaultValue: "Failed to read" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};

// ── search_docs ──
// 折叠行 =「检索知识库 · query」,secondary =「N 处命中」;详情 = 命中章节按文档分组
// (grep 式:文档头栏 + 每条命中的章节标题 + 片段),让 operator 核实 agent 搜到了什么。

export const SearchDocsComponent = ({ part }: ToolComponentProps<SearchDocsOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as SearchDocsInput | undefined;
  const data = part.output as SearchDocsOutput | undefined;
  const { isPending, isDone } = getToolStatus(part);

  const verb = t("tools.knowledge.searchVerb", { defaultValue: "Search knowledge base" });
  const primary =
    isPending && !input?.query
      ? t("tools.knowledge.searching", { defaultValue: "Searching…" })
      : buildVerbWithTarget(verb, input?.query);
  const count = data?.hits.length;
  const secondary =
    isDone && count != null ? t("tools.knowledge.hits", { count, defaultValue: "{{count}} hits" }) : undefined;

  const hasHits = data && data.hits.length > 0;

  return (
    <CollapsibleToolLine part={part} icon={<TextSearch className="size-3.5" />} primary={primary} secondary={secondary}>
      {isPending ? (
        <div className="px-2 py-1.5">
          <OutputSkeleton />
        </div>
      ) : hasHits ? (
        <div className="divide-border/40 divide-y">
          {groupHitsByDocument(data.hits).map(([document, hits]) => (
            <div key={document}>
              <div className="bg-sidebar flex items-center gap-1.5 px-3 py-1.5">
                <FileText className="text-muted-foreground size-3.5 shrink-0" />
                <span className="min-w-0 truncate text-xs font-medium">{document}</span>
              </div>
              {hits.map((hit, idx) => (
                <div key={idx} className="hover:bg-muted/20 px-3 py-1.5 transition-colors">
                  <div className="text-foreground/85 truncate text-xs font-medium" title={hit.sectionTitle}>
                    {hit.sectionTitle}
                  </div>
                  <div className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">{hit.text}</div>
                </div>
              ))}
            </div>
          ))}
          {data.truncated && (
            <div className="text-muted-foreground/60 text-2xs px-3 py-1.5">
              {t("tools.knowledge.truncated", { defaultValue: "More hits dropped — narrow the query." })}
            </div>
          )}
        </div>
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.knowledge.searchError", { defaultValue: "Search failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};

function groupHitsByDocument(hits: SearchDocsHit[]): [string, SearchDocsHit[]][] {
  const grouped = new Map<string, SearchDocsHit[]>();
  for (const hit of hits) {
    const arr = grouped.get(hit.document) ?? [];
    arr.push(hit);
    grouped.set(hit.document, arr);
  }
  return [...grouped.entries()];
}

// ── read_section ──
// 折叠行 =「阅读章节 · sectionTitle」;详情 = OutputCell:header(章节标题 + copy 正文)+
// Streamdown markdown 正文 + footer(续读 cursor / 子章节数)。正文是 markdown 不是代码,
// 故用 Streamdown 而非 NotebookCode。

export const ReadSectionComponent = ({ part }: ToolComponentProps<ReadSectionOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as ReadSectionInput | undefined;
  const data = part.output as ReadSectionOutput | undefined;
  const { isPending } = getToolStatus(part);

  const sectionTitle = data?.sectionTitle ?? input?.section ?? input?.document ?? "";
  const primary = isPending
    ? t("tools.knowledge.reading", { defaultValue: "Reading section…" })
    : buildVerbWithTarget(t("tools.knowledge.readSectionVerb", { defaultValue: "Read section" }), sectionTitle, {
        separator: "space",
      });

  const footer =
    data && (data.cursor != null || (data.subsections && data.subsections.length > 0)) ? (
      <OutputMeta
        left={
          data.cursor != null ? (
            <span>{t("tools.knowledge.continues", { defaultValue: "Continues — more below" })}</span>
          ) : undefined
        }
        right={
          data.subsections && data.subsections.length > 0 ? (
            <span>
              {t("tools.knowledge.subsections", {
                count: data.subsections.length,
                defaultValue: "{{count}} subsections",
              })}
            </span>
          ) : undefined
        }
      />
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<FileText className="size-3.5" />} primary={primary} scrollBody={false}>
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && data.content ? (
        <OutputCell header={<OutputCellHeader title={sectionTitle} copyText={data.content} />} footer={footer}>
          <div className="text-foreground/85 px-3 py-2.5 text-sm">
            <Streamdown>{data.content}</Streamdown>
          </div>
        </OutputCell>
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.knowledge.readError", { defaultValue: "Failed to read" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
