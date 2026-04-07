"use client";

import { FileText, FolderOpen, Search } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsGrepInput, FsGrepOutput } from "@zapvol/common/tools/filesystem.tool";

import { cn } from "@/lib/utils";
import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

export default function FsGrep({ part }: ToolComponentProps<FsGrepOutput>) {
  const input = part.input as FsGrepInput;
  const data = part.output as FsGrepOutput | undefined;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <div className="bg-background flex min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2.5 py-1">
          <Search className="text-muted-foreground size-3.5 shrink-0" />
          <code className="text-foreground min-w-0 flex-1 truncate font-mono text-xs">{input?.pattern || "..."}</code>
        </div>
        {input?.path && (
          <div className="bg-background flex items-center gap-1.5 rounded-md border px-2.5 py-1">
            <FolderOpen className="text-muted-foreground size-3.5 shrink-0" />
            <span className="text-muted-foreground max-w-32 truncate font-mono text-xs">{input.path}</span>
          </div>
        )}
        {input?.glob && (
          <div className="bg-background flex items-center gap-1.5 rounded-md border px-2.5 py-1">
            <span className="text-muted-foreground font-mono text-xs">{input.glob}</span>
          </div>
        )}
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
          <div className="space-y-3 p-3">
            {Array.from({ length: 3 }, (_, g) => (
              <div key={g} className="space-y-1">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="ml-4 h-3.5 w-3/4" />
                <Skeleton className="ml-4 h-3.5 w-1/2" />
              </div>
            ))}
          </div>
        ) : data && isGrepContent(data) && data.matches && data.matches.length > 0 ? (
          <GrepContentResults matches={data.matches} pattern={data.pattern} />
        ) : data && isGrepFiles(data) && data.files && data.files.length > 0 ? (
          <div className="divide-y">
            {data.files.map((file, idx) => (
              <div key={idx} className="hover:bg-muted/30 flex items-center gap-2 px-3 py-1.5 transition-colors">
                <FileText className="text-muted-foreground size-3.5 shrink-0" />
                <span className="min-w-0 truncate font-mono text-xs">{file}</span>
              </div>
            ))}
          </div>
        ) : data && isGrepCount(data) && data.counts && data.counts.length > 0 ? (
          <div className="divide-y">
            {data.counts.map((item, idx) => (
              <div
                key={idx}
                className="hover:bg-muted/30 flex items-center justify-between gap-2 px-3 py-1.5 transition-colors"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="text-muted-foreground size-3.5 shrink-0" />
                  <span className="min-w-0 truncate font-mono text-xs">{item.file}</span>
                </div>
                <span className="text-muted-foreground shrink-0 font-mono text-xs">{item.count}</span>
              </div>
            ))}
          </div>
        ) : data ? (
          <div className="text-muted-foreground flex h-full items-center justify-center p-8 text-sm">
            No matches found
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
          {data ? (
            <>
              <span>{data.totalMatches} results</span>
              <span>{data.filesSearched} files searched</span>
              {data.truncated && <span className="font-medium text-amber-500">Truncated</span>}
            </>
          ) : (
            <span>Searching...</span>
          )}
        </div>
        {data?.outputMode && <span className="capitalize">{data.outputMode.replace(/_/g, " ")}</span>}
      </ToolStatusBar>
    </ToolRoot>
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
          <div className="bg-muted/20 flex items-center gap-1.5 px-3 py-1.5">
            <FileText className="text-primary size-3.5 shrink-0" />
            <span className="min-w-0 truncate font-mono text-xs font-medium">{file}</span>
            <span className="text-muted-foreground/60 ml-auto shrink-0 text-[10px]">
              {fileMatches.length} match{fileMatches.length > 1 ? "es" : ""}
            </span>
          </div>
          {/* Match lines */}
          {fileMatches.map((m, idx) => (
            <div key={idx} className="hover:bg-muted/20 flex transition-colors">
              <span className="text-muted-foreground/40 w-12 shrink-0 py-0.5 pr-2 text-right font-mono text-[11px] select-none">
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
