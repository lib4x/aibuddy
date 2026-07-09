"use client";

import { useMemo } from "react";
import { FileCheck2, FileDiff } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsEditFileInput, FsEditFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { cn, getLanguageByPath, getToolStatus, toDisplayPath } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolEmptyResult, ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { OutputCell, OutputCellHeader, OutputMeta, OutputSkeleton } from "@/tools/components/notebook-code";

// edit_file 折叠行 = 「Edit file · leaf」,secondary = 「N edits · M lines changed」;
// 详情 = OutputCell:header(文件名)+ 行级 diff(LCS,绿增红删)+ footer(+N -M · 语言)。
// 与 read_file / write_file 同一条 reasoning 行轨道(CollapsibleToolLine + OutputCell)。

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
      <div className={cn("text-2xs flex shrink-0 gap-0.5 px-1.5 py-px font-mono leading-5 select-none", styles.lineNo)}>
        <span className="w-5 text-right">{line.oldLineNo ?? ""}</span>
        <span className="w-5 text-right">{line.newLineNo ?? ""}</span>
      </div>
      <span className={cn("w-4 shrink-0 text-center font-mono text-xs leading-5 font-bold select-none", styles.text)}>
        {prefix}
      </span>
      <span className={cn("min-w-0 flex-1 font-mono text-xs leading-5 break-all whitespace-pre-wrap", styles.text)}>
        {line.content || " "}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export const FsEditFileComponent = ({ part }: ToolComponentProps<FsEditFileOutput>) => {
  const { t } = useTranslation("common");
  const input = (part.input ?? {}) as Partial<FsEditFileInput>;
  const data = part.output as FsEditFileOutput | undefined;
  const { isPending, isDone } = getToolStatus(part);

  const filePath = input.path ?? "";
  const leaf = filePath.split(/[/\\]/).pop() || filePath;
  const language = filePath ? getLanguageByPath(filePath) : "";

  const diffLines = useMemo(() => {
    if (!input.old_string && !input.new_string) return [];
    return computeLineDiff(input.old_string ?? "", input.new_string ?? "");
  }, [input.old_string, input.new_string]);

  const addedCount = diffLines.filter((l) => l.type === "added").length;
  const removedCount = diffLines.filter((l) => l.type === "removed").length;

  const primary = isPending
    ? t("tools.fs.edit", { defaultValue: "Edit file" })
    : buildVerbWithTarget(t("tools.fs.edit", { defaultValue: "Edit file" }), leaf);
  const secondary =
    isDone && data?.operationsApplied != null && data?.linesChanged != null
      ? t("tools.fs.editStats", {
          ops: data.operationsApplied,
          lines: data.linesChanged,
          defaultValue: "{{ops}} edits · {{lines}} lines changed",
        })
      : undefined;

  const header = filePath ? <OutputCellHeader title={leaf} titleAttr={toDisplayPath(filePath)} /> : undefined;
  const footer =
    diffLines.length > 0 ? (
      <OutputMeta
        left={
          <span className="font-medium">
            {addedCount > 0 && <span className="text-success">+{addedCount}</span>}
            {removedCount > 0 && <span className="text-destructive"> -{removedCount}</span>}
          </span>
        }
        right={
          <span className="flex items-center gap-3">
            {input.replace_all && <span>Replace all</span>}
            {language && <span>{language}</span>}
          </span>
        }
      />
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<FileDiff className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {diffLines.length > 0 ? (
        <OutputCell header={header} footer={footer} followTail={isPending}>
          <div className="py-1.5">
            {diffLines.map((line, idx) => (
              <DiffLineRow key={idx} line={line} />
            ))}
          </div>
        </OutputCell>
      ) : isPending ? (
        <OutputCell>
          <OutputSkeleton />
        </OutputCell>
      ) : data ? (
        <ToolEmptyResult
          icon={<FileCheck2 className="text-muted-foreground/50 size-5" strokeWidth={1.5} />}
          title={t("tools.fs.editEmptyTitle", { defaultValue: "No changes to display" })}
          description={t("tools.fs.editEmptyDescription", {
            defaultValue: "The edit completed without producing visible diff lines.",
          })}
        />
      ) : part.state === "output-error" ? (
        <ToolErrorEmpty part={part} title={t("tools.fs.editError", { defaultValue: "Edit failed" })} />
      ) : null}
    </CollapsibleToolLine>
  );
};
