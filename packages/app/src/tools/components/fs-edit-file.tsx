"use client";

import { useMemo } from "react";
import { FileCheck2, MinusCircle, PlusCircle } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsEditFileInput, FsEditFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { cn, getLanguageByPath } from "@/lib/utils";
import {
  ToolBarHeader,
  ToolHeaderPath,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Badge } from "@/components/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

// ---------------------------------------------------------------------------
// Diff computation utilities
// ---------------------------------------------------------------------------

interface DiffLine {
  type: "unchanged" | "removed" | "added";
  content: string;
  oldLineNo?: number;
  newLineNo?: number;
}

function computeLineDiff(oldStr: string, newStr: string): DiffLine[] {
  const oldLines = oldStr.split("\n");
  const newLines = newStr.split("\n");
  const m = oldLines.length;
  const n = newLines.length;

  if (m * n > 100_000) {
    const result: DiffLine[] = [];
    let oldNo = 1;
    for (const line of oldLines) {
      result.push({ type: "removed", content: line, oldLineNo: oldNo++ });
    }
    let newNo = 1;
    for (const line of newLines) {
      result.push({ type: "added", content: line, newLineNo: newNo++ });
    }
    return result;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = oldLines[i - 1] === newLines[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  const stack: DiffLine[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      stack.push({ type: "unchanged", content: oldLines[i - 1], oldLineNo: i, newLineNo: j });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      stack.push({ type: "added", content: newLines[j - 1], newLineNo: j });
      j--;
    } else {
      stack.push({ type: "removed", content: oldLines[i - 1], oldLineNo: i });
      i--;
    }
  }

  const result: DiffLine[] = [];
  for (let k = stack.length - 1; k >= 0; k--) {
    result.push(stack[k]);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Diff Line Component
// ---------------------------------------------------------------------------

const LINE_STYLES = {
  removed: {
    bg: "bg-red-500/10",
    border: "border-l-red-500/60",
    text: "text-red-700 dark:text-red-400",
    lineNo: "text-red-500/60",
  },
  added: {
    bg: "bg-green-500/10",
    border: "border-l-green-500/60",
    text: "text-green-700 dark:text-green-400",
    lineNo: "text-green-500/60",
  },
  unchanged: {
    bg: "",
    border: "border-l-transparent",
    text: "text-muted-foreground",
    lineNo: "text-muted-foreground/50",
  },
} as const;

function DiffLineRow({ line }: { line: DiffLine }) {
  const styles = LINE_STYLES[line.type];
  const prefix = line.type === "removed" ? "-" : line.type === "added" ? "+" : " ";

  return (
    <div className={cn("group flex border-l-2", styles.bg, styles.border)}>
      <div
        className={cn("flex shrink-0 gap-0.5 px-1.5 py-px font-mono text-[10px] leading-5 select-none", styles.lineNo)}
      >
        <span className="w-5 text-right">{line.oldLineNo ?? ""}</span>
        <span className="w-5 text-right">{line.newLineNo ?? ""}</span>
      </div>
      <span className={cn("w-4 shrink-0 text-center font-mono text-xs leading-5 font-bold select-none", styles.text)}>
        {prefix}
      </span>
      <span className={cn("min-w-0 flex-1 font-mono text-xs leading-5 break-all whitespace-pre-wrap", styles.text)}>
        {line.content || "\u00A0"}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

const SKELETON_WIDTHS = [72, 55, 85, 40, 60, 90];

export const FsEditFileComponent = ({ part }: ToolComponentProps<FsEditFileOutput>) => {
  const input = (part.input ?? {}) as Partial<FsEditFileInput>;
  const data = part.output as FsEditFileOutput | undefined;
  const isPending = part.state === "input-available" || part.state === "input-streaming";

  const path = input.path ?? "";
  const language = path ? getLanguageByPath(path) : "";

  const diffLines = useMemo(() => {
    if (!input.old_string && !input.new_string) return [];
    return computeLineDiff(input.old_string ?? "", input.new_string ?? "");
  }, [input.old_string, input.new_string]);

  const addedCount = diffLines.filter((l) => l.type === "added").length;
  const removedCount = diffLines.filter((l) => l.type === "removed").length;

  return (
    <ToolRoot>
      <ToolBarHeader
        state={part.state}
        trailing={
          diffLines.length > 0 ? (
            <div className="flex items-center gap-1.5 text-xs">
              {addedCount > 0 && (
                <span className="flex items-center gap-0.5 text-green-600 dark:text-green-400">
                  <PlusCircle className="size-3" />
                  {addedCount}
                </span>
              )}
              {removedCount > 0 && (
                <span className="flex items-center gap-0.5 text-red-600 dark:text-red-400">
                  <MinusCircle className="size-3" />
                  {removedCount}
                </span>
              )}
            </div>
          ) : undefined
        }
      >
        <ToolHeaderPath path={path} />
      </ToolBarHeader>

      <ToolScrollArea>
        {diffLines.length > 0 ? (
          diffLines.map((line, idx) => <DiffLineRow key={idx} line={line} />)
        ) : isPending && !input.old_string ? (
          <div className="space-y-1 py-2">
            {SKELETON_WIDTHS.map((w, i) => (
              <div key={i} className="flex items-center">
                <span className="text-muted-foreground/20 w-12 shrink-0 pr-3 text-right font-mono text-xs">
                  {i + 1}
                </span>
                <Skeleton className="h-4" style={{ width: `${w}%` }} />
              </div>
            ))}
          </div>
        ) : data && diffLines.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon" className="surface-elevated-soft bg-muted/60 size-14 rounded-2xl">
                <FileCheck2 className="text-muted-foreground/70 size-6" strokeWidth={1.5} />
              </EmptyMedia>
              <EmptyTitle>No changes to display</EmptyTitle>
              <EmptyDescription>The edit completed without producing visible diff lines.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Edit operation failed
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          {data && (
            <span>
              {data.operationsApplied} op{data.operationsApplied > 1 ? "s" : ""}
            </span>
          )}
          {language && <span>{language}</span>}
        </div>
        <div className="flex items-center gap-3">
          {input.replace_all && (
            <Badge variant="outline" className="text-[10px]">
              Replace All
            </Badge>
          )}
          {isPending && <span>Editing...</span>}
        </div>
      </ToolStatusBar>
    </ToolRoot>
  );
};
