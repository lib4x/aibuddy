"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Package } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type { CompleteInput, CompleteOutput } from "@aibuddy/common/tools/complete.tool";

import { cn } from "@/lib/utils";
import { FileChip } from "@/components/ai-elements/file-chip";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { getPartErrorText } from "@/components/ai-elements/tool-view";
import { useToolActions } from "@/stores/tool-store";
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
 * 只有 chip 本体是打开 workspace 预览的点击区(summary 文字不再可点)—— 故 chip 自带
 * `onOpen`,包一层 role="button" 的可点区并显 pointer 光标。下载是次级动作,stopPropagation
 * 避免连带打开面板。
 */
const ArtifactPill = ({
  path,
  size,
  downloading,
  onOpen,
  onDownload,
}: {
  path: string;
  size?: number;
  downloading: boolean;
  onOpen?: () => void;
  onDownload?: (path: string) => void;
}) => {
  const { t } = useTranslation("task");

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen?.();
        }
      }}
      className="w-fit cursor-pointer outline-none"
    >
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
    </div>
  );
};

/**
 * Deliverable summary, clamped to two lines with an expand toggle. A `complete`
 * summary should read as a short conclusion (the tool description asks for 1-2
 * sentences, full write-up in the file), but a worker that over-writes would
 * otherwise flood the chat timeline — and N stacked members compound it. Clamping
 * to two lines keeps every delivery scannable as a headline; the full text is one
 * tap away. Only shows the toggle when the text actually overflows the clamp.
 * Handles streaming growth (re-measures as the text arrives).
 */
const ClampedSummary = ({ text }: { text: string }) => {
  const { t } = useTranslation("task");
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    // Measure against the clamped box; once overflowing, keep the flag so the
    // toggle persists while expanded. Skip measuring when expanded (unclamped).
    if (expanded) return;
    const el = ref.current;
    if (el) setOverflowing(el.scrollHeight - el.clientHeight > 1);
  }, [text, expanded]);

  return (
    <div className="flex flex-col">
      <div ref={ref} className={cn("text-foreground wrap-break-word whitespace-pre-wrap", !expanded && "line-clamp-2")}>
        {text}
      </div>
      {overflowing && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-muted-foreground hover:text-foreground mt-1 flex w-fit cursor-pointer items-center gap-1 text-xs transition-colors"
        >
          {/* Chevron makes 展开/收起 read as a control (not body text) and matches the
              brief band's expand affordance — right=collapsed, down=expanded. */}
          {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
          {expanded ? t("workspace.deliverables.showLess") : t("workspace.deliverables.showMore")}
        </button>
      )}
    </div>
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
          {/* Clamp + hover-for-full: a delivery error can carry a long detail; keep
              the inline card scannable rather than letting it flood the timeline.
              line-clamp-3 matches the shared inline error treatment (ToolErrorEmpty). */}
          <div className="line-clamp-3 flex-1 wrap-break-word" title={message}>
            {message}
          </div>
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
/** 内联卡直出的文件上限 —— 超出走「查看全部」跳成果面板,不在流里堆一长串。 */
const INLINE_MAX_FILES = 3;

export const CompleteInlineComponent = ({ part }: ToolInlineComponentProps) => {
  const { t } = useTranslation("task");
  const { openDeliverables } = useToolActions();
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

  // 点某个文件 → 打开任务级成果面板并直接预览该文件(整任务范围,前后翻遍历全部;
  // 返回落到聚合总览,该文件就在它那轮的分组里,不隔离成"本次交付")。
  const openPreview = useCallback(
    (path: string) => {
      if (output?.taskId) openDeliverables({ taskId: output.taskId, previewPath: path });
    },
    [output?.taskId, openDeliverables],
  );
  // "查看全部" —— 打开成果面板的聚合总览。溢出文件交给面板,内联卡不再自持可展开列表。
  const openAll = useCallback(() => {
    if (output?.taskId) openDeliverables({ taskId: output.taskId, previewPath: null });
  }, [output?.taskId, openDeliverables]);

  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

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

  // 只有交付物 chip 是打开面板的点击区。root 拦下冒泡(neutralize message-part 的
  // panel-expand 整卡点击),并把继承自父层的 cursor-pointer 复位成 auto —— summary
  // 文字既不可点,也不再显 pointer 光标;pill 自带 pointer + onOpen。
  return (
    <div className="flex cursor-auto flex-col" onClick={(e) => e.stopPropagation()}>
      {/* Summary — clamped to a few lines (expand for full) so a long member
          write-up doesn't flood the timeline; streams in during input-streaming. */}
      <div className="py-1 text-sm leading-relaxed">
        {!input.summary ? <CompleteSkeleton /> : <ClampedSummary text={input.summary} />}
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
          骨架 pill 占位,与最终形一致(同 count 分派)。折叠头只负责展开/收起 pill 列表,
          真正打开面板的点击区在 pill 自身(onOpen)。 */}
      {count === 1 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {streaming ? (
            <PillSkeleton />
          ) : (
            <ArtifactPill
              path={artifacts[0].path}
              size={artifacts[0].size}
              downloading={downloadingPath === artifacts[0].path}
              onOpen={() => openPreview(artifacts[0].path)}
              onDownload={handleDownload}
            />
          )}
        </div>
      ) : count > 1 ? (
        // 前 INLINE_MAX_FILES 个文件直出为 pill(点击直接预览),溢出走「查看全部 → 成果面板」。
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {streaming
            ? Array.from({ length: Math.min(count, INLINE_MAX_FILES) }, (_, i) => <PillSkeleton key={i} />)
            : artifacts
                .slice(0, INLINE_MAX_FILES)
                .map((artifact) => (
                  <ArtifactPill
                    key={artifact.path}
                    path={artifact.path}
                    size={artifact.size}
                    downloading={downloadingPath === artifact.path}
                    onOpen={() => openPreview(artifact.path)}
                    onDownload={handleDownload}
                  />
                ))}
          {!streaming && artifacts.length > INLINE_MAX_FILES && (
            <button
              type="button"
              onClick={openAll}
              className="text-muted-foreground hover:text-foreground flex cursor-pointer items-center gap-0.5 text-sm transition-colors"
            >
              {t("workspace.artifact.viewAll", { count: artifacts.length })}
              <ChevronRight className="size-4" />
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
};
