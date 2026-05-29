"use client";

import type { ToolComponentProps } from "@zapvol/common";
import type { FsReadFileInput, FsReadFileOutput } from "@zapvol/common/tools/filesystem.tool";

import { cn, formatBytes, getLanguageByPath, isRenderablePath } from "@/lib/utils";
import {
  getPartErrorText,
  ToolBarHeader,
  ToolHeaderPath,
  ToolRoot,
  ToolScrollArea,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { Skeleton } from "@/components/ui/skeleton";

const SKELETON_WIDTHS = [72, 45, 85, 60, 38, 90, 55, 68];

/**
 * 行号 + 单行文本的统一渲染器。
 * 所有状态（success / binary / error）共用同一个 line-numbered viewer 壳子，
 * 只换"行内容"和文字 tone —— 容器形态保持一致，避免 error 飘成异类 pill。
 */
function LinedText({
  lines,
  startLine = 1,
  tone = "default",
}: {
  lines: string[];
  startLine?: number;
  tone?: "default" | "muted" | "error";
}) {
  return (
    <div className="font-mono text-xs leading-5">
      {lines.map((line, i) => (
        <div key={i} className="hover:bg-muted/30 flex">
          <span className="text-muted-foreground/40 w-12 shrink-0 pr-3 text-right select-none">{startLine + i}</span>
          <span
            className={cn(
              "min-w-0 flex-1 pr-4 break-all whitespace-pre-wrap",
              tone === "error" && "text-destructive",
              tone === "muted" && "text-muted-foreground/70 italic",
            )}
          >
            {line || " "}
          </span>
        </div>
      ))}
    </div>
  );
}

export const FsReadFileComponent = ({ part }: ToolComponentProps<FsReadFileOutput>) => {
  const input = part.input as FsReadFileInput | undefined;
  const data = part.output as FsReadFileOutput | undefined;

  const path = input?.path ?? "";
  const language = path ? getLanguageByPath(path) : "";
  const startLine = (data?.offset ?? 0) + 1;
  const isLoading = part.state === "input-streaming" || part.state === "input-available";

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderPath path={path} />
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
          <LinedText lines={data.content.split("\n")} startLine={startLine} />
        ) : data ? (
          <LinedText
            lines={[
              `Binary ${data.path?.split(".").pop()?.toUpperCase() ?? ""} file`,
              "Preview not available — download or open externally to view.",
            ]}
            tone="muted"
          />
        ) : part.state === "output-error" ? (
          <LinedText lines={(getPartErrorText(part) ?? "Failed to read file").split("\n")} tone="error" />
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
