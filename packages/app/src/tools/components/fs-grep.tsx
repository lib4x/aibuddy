"use client";

import { FileText, FolderSearch, SearchX } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsGrepInput, FsGrepOutput } from "@zapvol/common/tools/filesystem.tool";

import { getToolStatus, toDisplayPath } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputMeta, OutputSkeleton } from "@/tools/components/notebook-code";

// grep 折叠行 = 「Grep · /pattern/」,secondary = 「N matches in M files」;详情 =
// OutputCell:按文件分组的命中行(IDE 风格,高亮匹配)+ footer(范围 / outputMode / 截断)。
// 与 read_file / write_file 同一条 reasoning 行轨道(CollapsibleToolLine + OutputCell)。

export default function FsGrep({ part }: ToolComponentProps<FsGrepOutput>) {
  const { t } = useTranslation("common");
  const input = part.input as FsGrepInput | undefined;
  const data = part.output as FsGrepOutput | undefined;
  const { isPending, isDone } = getToolStatus(part.state);

  const grepVerb = t("tools.fs.grep", { defaultValue: "Grep" });
  const primary = buildVerbWithTarget(grepVerb, input?.pattern ? `/${input.pattern}/` : "");
  const secondary =
    isDone && data
      ? t("tools.fs.grepStats", {
          matches: data.totalMatches ?? 0,
          files: data.filesSearched ?? 0,
          defaultValue: "{{matches}} matches in {{files}} files",
        })
      : undefined;

  const footer = data ? (
    <OutputMeta
      left={
        <span className="flex items-center gap-3">
          {input?.path && <span className="font-mono">in {toDisplayPath(input.path)}</span>}
          {input?.glob && <span className="font-mono">{input.glob}</span>}
          {data.truncated && <span className="text-warning font-medium">Truncated</span>}
        </span>
      }
      right={data.outputMode ? <span className="capitalize">{data.outputMode.replace(/_/g, " ")}</span> : undefined}
    />
  ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<FolderSearch className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data && isGrepContent(data) && data.matches && data.matches.length > 0 ? (
        <OutputCell footer={footer}>
          <GrepContentResults matches={data.matches} pattern={data.pattern} />
        </OutputCell>
      ) : data && isGrepFiles(data) && data.files && data.files.length > 0 ? (
        <OutputCell footer={footer}>
          <div className="divide-y">
            {data.files.map((file, idx) => (
              <div key={idx} className="hover:bg-muted/30 flex items-center gap-2 px-3 py-1.5 transition-colors">
                <FileText className="text-muted-foreground size-3.5 shrink-0" />
                <span className="min-w-0 truncate text-xs">{toDisplayPath(file)}</span>
              </div>
            ))}
          </div>
        </OutputCell>
      ) : data && isGrepCount(data) && data.counts && data.counts.length > 0 ? (
        <OutputCell footer={footer}>
          <div className="divide-y">
            {data.counts.map((item, idx) => (
              <div
                key={idx}
                className="hover:bg-muted/30 flex items-center justify-between gap-2 px-3 py-1.5 transition-colors"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="text-muted-foreground size-3.5 shrink-0" />
                  <span className="min-w-0 truncate text-xs">{toDisplayPath(item.file)}</span>
                </div>
                <span className="text-muted-foreground shrink-0 font-mono text-xs">{item.count}</span>
              </div>
            ))}
          </div>
        </OutputCell>
      ) : data ? (
        <ToolEmptyResult
          icon={<SearchX className="text-muted-foreground/50 size-5" strokeWidth={1.5} />}
          title={t("tools.fs.grepEmptyTitle", { defaultValue: "No matches found" })}
          description={t("tools.fs.grepEmptyDescription", {
            defaultValue: "The pattern did not match any lines in the searched files.",
          })}
        />
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.grepError", { defaultValue: "Grep failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
}

// ---------------------------------------------------------------------------
// Grep content results — grouped by file, IDE style
// ---------------------------------------------------------------------------

interface GrepMatch {
  file: string;
  line: number;
  content: string;
  matchedText: string;
}

function GrepContentResults({ matches, pattern }: { matches: GrepMatch[]; pattern: string }) {
  // Group matches by file
  const grouped = new Map<string, GrepMatch[]>();
  for (const m of matches) {
    const arr = grouped.get(m.file) || [];
    arr.push(m);
    grouped.set(m.file, arr);
  }

  return (
    <div className="divide-y">
      {[...grouped.entries()].map(([file, fileMatches]) => (
        <div key={file}>
          {/* File header */}
          <div className="bg-sidebar flex items-center gap-1.5 px-3 py-1.5">
            <FileText className="text-muted-foreground size-3.5 shrink-0" />
            <span className="min-w-0 truncate text-xs font-medium">{toDisplayPath(file)}</span>
            <span className="text-muted-foreground/60 text-2xs ml-auto shrink-0">
              {fileMatches.length} match{fileMatches.length > 1 ? "es" : ""}
            </span>
          </div>
          {/* Match lines */}
          {fileMatches.map((m, idx) => (
            <div key={idx} className="hover:bg-muted/20 flex transition-colors">
              <span className="text-muted-foreground/40 text-2xs w-12 shrink-0 py-0.5 pr-2 text-right font-mono select-none">
                {m.line}
              </span>
              <span className="min-w-0 flex-1 overflow-hidden py-0.5 pr-3 font-mono text-xs break-all whitespace-pre-wrap">
                <HighlightMatch content={m.content} pattern={pattern} />
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Highlight matched text in search results
// ---------------------------------------------------------------------------

function HighlightMatch({ content, pattern }: { content: string; pattern: string }) {
  if (!pattern) return <>{content}</>;

  const parts: { text: string; highlight: boolean }[] = [];
  let remaining = content;
  const lowerPattern = pattern.toLowerCase();

  while (remaining.length > 0) {
    const idx = remaining.toLowerCase().indexOf(lowerPattern);
    if (idx === -1) {
      parts.push({ text: remaining, highlight: false });
      break;
    }
    if (idx > 0) {
      parts.push({ text: remaining.slice(0, idx), highlight: false });
    }
    parts.push({ text: remaining.slice(idx, idx + pattern.length), highlight: true });
    remaining = remaining.slice(idx + pattern.length);
  }

  return (
    <>
      {parts.map((p, i) =>
        p.highlight ? (
          <mark key={i} className="text-foreground rounded-sm bg-yellow-300/40 px-0.5 dark:bg-yellow-500/30">
            {p.text}
          </mark>
        ) : (
          <span key={i} className="text-muted-foreground">
            {p.text}
          </span>
        ),
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Type Guards
// ---------------------------------------------------------------------------

function isGrepContent(data: FsGrepOutput): data is FsGrepOutput & { outputMode: "content" } {
  return data.outputMode === "content";
}

function isGrepFiles(data: FsGrepOutput): data is FsGrepOutput & { outputMode: "files_with_matches" } {
  return data.outputMode === "files_with_matches";
}

function isGrepCount(data: FsGrepOutput): data is FsGrepOutput & { outputMode: "count" } {
  return data.outputMode === "count";
}
