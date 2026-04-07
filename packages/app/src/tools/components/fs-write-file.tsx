"use client";

import { File, FilePlus } from "lucide-react";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsWriteFileInput, FsWriteFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { getLanguageByPath, isRenderablePath } from "@/lib/utils";
import { ThrottledMessageResponse } from "@/components/ai-elements/message";
import { ToolBarHeader, ToolRoot, ToolScrollArea, ToolStatusBar } from "@/components/ai-elements/tool-view";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

const SKELETON_WIDTHS = [72, 45, 85, 60, 38, 90, 55, 68];

export const FsWriteFileComponent = ({ part }: ToolComponentProps<FsWriteFileOutput>) => {
  const input = (part.input ?? {}) as Partial<FsWriteFileInput>;
  const data = part.output as FsWriteFileOutput | undefined;

  const isPending = part.state === "input-available" || part.state === "input-streaming";

  const path = input.path ?? "";
  const filename = path.split(/[/\\]/).pop() || "Untitled";
  const language = path ? getLanguageByPath(path) : "";
  const isMarkdown = language === "markdown";

  const markdownContent =
    input.content && isMarkdown
      ? input.content
      : input.content
        ? "```" + language + "\n" + input.content + "\n```"
        : "";

  const showBinaryFallback = path && !isRenderablePath(path);

  return (
    <ToolRoot>
      <ToolBarHeader
        state={part.state}
        trailing={
          data && (
            <Badge variant="outline" className="ml-1 text-[10px]">
              {data.created ? "NEW" : "MODIFIED"}
            </Badge>
          )
        }
      >
        <div className="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
          <FilePlus className="size-3.5 shrink-0" />
          <span className="truncate font-mono">{filename}</span>
        </div>
      </ToolBarHeader>

      <ToolScrollArea>
        {!input.content && isPending ? (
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
        ) : showBinaryFallback ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-10">
            <File className="text-muted-foreground size-12 opacity-30" />
            <span className="text-sm font-medium">{path.split(".").pop()?.toUpperCase()} File</span>
            <span className="text-muted-foreground text-xs">Binary content - direct preview not available</span>
          </div>
        ) : (
          <ThrottledMessageResponse
            throttle={{ wait: 100 }}
            className="size-full px-4 py-2 text-xs [&_pre]:break-words [&_pre]:whitespace-pre-wrap"
          >
            {markdownContent}
          </ThrottledMessageResponse>
        )}
      </ToolScrollArea>

      <ToolStatusBar>
        <div className="flex items-center gap-3">
          <span>{input.encoding?.toUpperCase() || "UTF-8"}</span>
          {language && <span>{language}</span>}
        </div>
        <div className="flex items-center gap-3">
          {data ? (
            <span className="font-medium text-emerald-600/80">{data.bytesWritten} bytes written</span>
          ) : (
            <span>
              {input.content?.length || 0} chars{isPending ? " writing..." : ""}
            </span>
          )}
        </div>
      </ToolStatusBar>
    </ToolRoot>
  );
};
