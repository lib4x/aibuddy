"use client";

import { File, FileText } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsReadFileInput, FsReadFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { getLanguageByPath, isRenderablePath } from "@/lib/utils";
import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

const SKELETON_WIDTHS = [72, 45, 85, 60, 38, 90, 55, 68];

export const FsReadFileComponent = ({ part }: ToolComponentProps<FsReadFileOutput>) => {
  const input = part.input as FsReadFileInput | undefined;
  const data = part.output as FsReadFileOutput | undefined;

  const path = input?.path ?? "";
  const filename = path.split(/[/\\]/).pop() || "Untitled";
  const language = path ? getLanguageByPath(path) : "";
  const startLine = (data?.offset ?? 0) + 1;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
          <FileText className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{filename}</span>
        </div>
      </ToolBarHeader>

      <ToolScrollArea>
        {isLoading ? (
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
        ) : data && isRenderablePath(data.path) ? (
          <div className="font-mono text-xs leading-5">
            {data.content.split("\n").map((line, i) => (
              <div key={i} className="hover:bg-muted/30 flex">
                <span className="text-muted-foreground/40 w-12 shrink-0 pr-3 text-right select-none">
                  {startLine + i}
                </span>
                <span className="min-w-0 flex-1 pr-4 break-all whitespace-pre-wrap">{line || " "}</span>
              </div>
            ))}
          </div>
        ) : data ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-10">
            <File className="text-muted-foreground size-12 opacity-30" />
            <span className="text-sm font-medium">{data.path?.split(".").pop()?.toUpperCase()} File</span>
            <span className="text-muted-foreground text-xs">Binary content - direct preview not available</span>
          </div>
        ) : part.state === "output-error" ? (
          <div className="p-4">
            <div className="bg-destructive/10 text-destructive border-destructive/20 rounded-md border p-3 text-sm">
              Failed to read file
            </div>
          </div>
        ) : null}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          <span>{data?.encoding?.toUpperCase() || "UTF-8"}</span>
          {language && <span>{language}</span>}
        </div>
        <div className="flex items-center gap-3">
          {data && (
            <>
              <span>
                Ln {startLine}–{startLine + data.linesRead - 1} / {data.totalLines}
              </span>
              <span>{formatBytes(data.size)}</span>
            </>
          )}
        </div>
      </ToolStatusBar>
    </ToolRoot>
  );
};

function formatBytes(bytes: number, decimals = 2) {
  if (!+bytes) return "0 B";
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}
