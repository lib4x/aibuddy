"use client";

import { useCallback, useMemo, useState } from "react";
import { ChevronRight, Download, Package } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type { CompleteInput, CompleteOutput } from "@zapvol/common/tools/complete.tool";

import { cn } from "@/lib/utils";
import { FileChip } from "@/components/ai-elements/file-chip";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { getPartErrorText } from "@/components/ai-elements/tool-view";
import { artifactBasename, downloadArtifact } from "@/tools/components/artifact-utils";

/**
 * 共享的骨架屏占位
 */
const CompleteSkeleton = () => (
  <div className="flex flex-col gap-2 py-1">
    <Shimmer className="h-4 w-3/4">""</Shimmer>
    <Shimmer className="h-4 w-1/2">""</Shimmer>
  </div>
);

/**
 * 交付物 chip —— 走共享的 FileChip(与用户上传的入站文件同一形态),尾部挂 hover 显形的
 * 下载按钮。单文件与多文件走同一形态,1..N 统一。富预览留给点击后的 workspace 面板。
 *
 * 整张 complete 卡片由 message-part 的 panel-expand 包装成可点击(打开 workspace 预览),
 * 所以 chip 本体不自带 onClick;下载是次级动作,stopPropagation 避免连带打开面板。
 */
const ArtifactPill = ({
  path,
  size,
  downloading,
  onDownload,
}: {
  path: string;
  size?: number;
  downloading: boolean;
  onDownload?: (path: string) => void;
}) => {
  const { t } = useTranslation("task");

  return (
    <FileChip name={path} size={size} title={path} className={cn(downloading && "opacity-70")}>
      {onDownload && (
        <button
          type="button"
          aria-label={t("workspace.artifact.download")}
          disabled={downloading}
          onClick={(e) => {
            e.stopPropagation();
            if (downloading) return;
            onDownload(path);
          }}
          className="text-muted-foreground hover:text-foreground -mr-0.5 flex shrink-0 cursor-pointer items-center opacity-0 transition-opacity group-hover/chip:opacity-70"
        >
          <Download className="size-3.5" />
        </button>
      )}
    </FileChip>
  );
};

/** 单个骨架 pill —— input 阶段占位,形态与真实 chip 一致 */
const PillSkeleton = () => (
  <div className="border-border/60 bg-muted/30 flex animate-pulse items-center gap-1.5 rounded-md border px-2 py-1 opacity-60">
    <div className="bg-muted-foreground/20 size-3.5 shrink-0 rounded" />
    <div className="bg-muted-foreground/20 h-3 w-20 rounded" />
  </div>
);

/**
 * Complete 错误反馈组件 - 用于 output-error / output-denied 状态，展示真实错误信息
 */
const CompleteErrorComponent = ({ error }: { error?: string }) => {
  const message = error && error.trim() ? error : "交付过程中发生错误";
  return (
    <div className="flex flex-col">
      <div className="bg-destructive/5 text-destructive py-1 text-sm leading-relaxed">
        <div className="flex gap-2">
          <Package className="mt-0.5 size-4 shrink-0" />
          <div className="flex-1 wrap-break-word">{message}</div>
        </div>
      </div>
    </div>
  );
};

/**
 * Complete 内联组件
 *
 * 统一组件结构，summary 和 paths 始终在同一 DOM 位置，避免状态切换时重挂载：
 * - summary：input-streaming 阶段流式渲染，完成后保持稳定
 * - paths：input 阶段始终骨架态，output-available 后用完整 artifact 元数据渲染
 */
export const CompleteInlineComponent = ({ part }: ToolInlineComponentProps) => {
  const { t } = useTranslation("task");
  const input = useMemo(() => {
    if (part.input) return part.input as CompleteInput;

    const rawInput = "rawInput" in part ? (part as unknown as { rawInput?: string }).rawInput : undefined;

    if (typeof rawInput === "string" && rawInput) {
      try {
        return JSON.parse(rawInput) as CompleteInput;
      } catch {
        return { summary: rawInput, paths: [] } as unknown as CompleteInput;
      }
    }
    return { summary: "", paths: [] } as CompleteInput;
  }, [part]);

  const output = part.state === "output-available" && part.output ? (part.output as CompleteOutput) : undefined;

  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  // 多产物默认折叠 —— summary 下只留一行「N 个交付物」,点击展开 pill 列表,保持聊天流紧凑。
  const [expanded, setExpanded] = useState(false);

  const handleDownload = useCallback(
    async (path: string) => {
      if (!output?.taskId) return;
      setDownloadingPath(path);
      try {
        await downloadArtifact(output.taskId, path, artifactBasename(path));
      } catch {
        toast.error(t("workspace.artifact.downloadFailed"));
      } finally {
        setDownloadingPath(null);
      }
    },
    [output?.taskId, t],
  );

  // 错误状态 — 早返回
  if (part.state === "output-error" || part.state === "output-denied") {
    return <CompleteErrorComponent error={part.state === "output-denied" ? "交付被拒绝" : getPartErrorText(part)} />;
  }
  if (part.state === "output-available" && !part.output) {
    return <CompleteErrorComponent error="返回数据为空" />;
  }

  const skipped = output?.skipped ?? [];
  const artifacts = output?.artifacts ?? [];
  // 流式与最终统一按 count 分派:input 阶段用 paths 数量(边流边增),output 阶段用真实
  // artifacts 数量。单文件→直出 pill,多文件→折叠。data 缺失处以骨架 pill 占位,避免
  // 完成瞬间从「展开骨架列」snap 成「折叠一行」的跳变。
  const streaming = !output;
  const count = output ? artifacts.length : (input.paths?.length ?? 0);

  return (
    <div className="flex flex-col">
      {/* Summary — 流式渲染，完成后保持稳定 */}
      <div className="py-1 text-sm leading-relaxed">
        <div className="text-foreground shrink-0 wrap-break-word whitespace-pre-wrap">
          {!input.summary ? <CompleteSkeleton /> : input.summary}
        </div>
      </div>

      {/* Skipped paths — 仅 output 阶段 */}
      {skipped.length > 0 && (
        <div className="text-muted-foreground mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs">
          <span className="font-medium">以下路径未交付：</span>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {skipped.map((s, i) => (
              <li key={i}>
                <span className="font-mono">{s.path}</span> — {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Paths — 单文件直出 pill;多文件折叠成「N 个交付物」一行,点击展开。流式阶段用
          骨架 pill 占位,与最终形一致(同 count 分派)。折叠头 stopPropagation,与整卡
          点击(打开面板)分离。 */}
      {count === 1 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {streaming ? (
            <PillSkeleton />
          ) : (
            <ArtifactPill
              path={artifacts[0].path}
              size={artifacts[0].size}
              downloading={downloadingPath === artifacts[0].path}
              onDownload={handleDownload}
            />
          )}
        </div>
      ) : count > 1 ? (
        <div className="mt-3 flex flex-col">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setExpanded((v) => !v);
            }}
            className="text-foreground flex w-fit cursor-pointer items-center gap-1 text-sm transition-colors"
          >
            <span>{t("workspace.artifact.deliverables", { count })}</span>
            <ChevronRight className={cn("size-4 transition-transform", expanded && "rotate-90")} />
          </button>
          {expanded && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {streaming
                ? Array.from({ length: count }, (_, i) => <PillSkeleton key={i} />)
                : artifacts.map((artifact) => (
                    <ArtifactPill
                      key={artifact.path}
                      path={artifact.path}
                      size={artifact.size}
                      downloading={downloadingPath === artifact.path}
                      onDownload={handleDownload}
                    />
                  ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
