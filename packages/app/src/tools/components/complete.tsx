"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ChevronDown, ChevronRight, ChevronUp, Download, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type { Artifact, CompleteInput, CompleteOutput, CompleteSuggestion } from "@aibuddy/common/tools/complete.tool";

import { useChatActions } from "@/context/chat-actions-context";

import {
  FILE_GLYPH_CLASS,
  fileTypeColor,
  fileTypeIcon,
  formatFileSize,
  previewKind,
  splitFileName,
} from "@/lib/file-format";
import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { getPartErrorText } from "@/components/ai-elements/tool-view";
import { useToolActions } from "@/stores/tool-store";
import { artifactBasename, downloadArtifact, fetchArtifactObjectUrl } from "@/tools/components/artifact-utils";

/** 直出的文件数;自适应栅格下取 4,超出折进「展开」。 */
const INLINE_DEFAULT = 4;
/** 就地展开上限;再多则一屏铺不下,导去成果面板而非在流里堆一长列。 */
const INLINE_EXPAND_MAX = 8;
/** 自适应列:列数随容器宽度走(auto-fit / minmax),窄→1 列、对话列→2、成果面板→3。填满宽度、不截断。 */
const GRID_COLS = "grid-cols-[repeat(auto-fit,minmax(232px,1fr))]";

/**
 * 图片缩略图 —— 拉 artifact object URL 作 <img src>,加载中 / 失败回退到类型色图标。web-only
 * (裸 HTTP);desktop 二进制读取暂缺,失败即回退,不报错。卸载时释放 object URL。
 */
const ArtifactThumb = ({ taskId, path, fallback }: { taskId: string; path: string; fallback: ReactNode }) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let created: string | null = null;
    void fetchArtifactObjectUrl(taskId, path)
      .then((u) => {
        if (active) {
          created = u;
          setUrl(u);
        } else {
          URL.revokeObjectURL(u);
        }
      })
      .catch(() => {
        /* 回退到图标 */
      });
    return () => {
      active = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [taskId, path]);

  if (!url) return <>{fallback}</>;
  return <img src={url} alt="" className="size-full object-cover" />;
};

/** 名 + 「类型 · 大小」副行 —— 富格与特征行共用的中段。 */
const NameMeta = ({ artifact, bold }: { artifact: Artifact; bold?: boolean }) => {
  const { t } = useTranslation("task");
  const color = fileTypeColor(artifact.path);
  const { stem, ext } = splitFileName(artifact.path);
  return (
    <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
      <span
        className={cn("text-foreground flex min-w-0 items-baseline text-sm", bold ? "font-semibold" : "font-medium")}
      >
        <span className="truncate">{stem}</span>
        {ext && <span className="text-foreground/60 shrink-0">{ext}</span>}
      </span>
      <span className="text-2xs text-muted-foreground flex items-center gap-1.5">
        <span className={cn("font-medium", FILE_GLYPH_CLASS[color])}>{t(`complete.kind.${color}`)}</span>
        <span className="bg-muted-foreground/40 size-0.5 rounded-full" />
        <span className="tabular-nums">{formatFileSize(artifact.size)}</span>
      </span>
    </span>
  );
};

/** 行内下载(次级动作,stopPropagation 不触发整行的打开预览)。 */
const DownloadButton = ({
  path,
  downloading,
  onDownload,
  className,
}: {
  path: string;
  downloading: boolean;
  onDownload: (path: string) => void;
  className?: string;
}) => {
  const { t } = useTranslation("task");
  return (
    <button
      type="button"
      aria-label={t("workspace.artifact.download")}
      disabled={downloading}
      onClick={(e) => {
        e.stopPropagation();
        if (!downloading) onDownload(path);
      }}
      className={cn(
        "text-muted-foreground/70 hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-md transition-colors",
        className,
      )}
    >
      <Download className="size-4" />
    </button>
  );
};

/**
 * 交付物富格 —— 二段式:名(拓展名常驻) + 「类型 · 大小」副行;左侧裸类型色字形(图片出缩略瓷砖),
 * 右侧**常驻**「下载 ↓ / 预览 ›」——触屏可见,不再靠 hover。整格点击打开成果面板预览。
 * 无外框:格直接坐在消息背景上,hover 才出圆角填充,与 summary 读成同一次输出。
 */
const DeliveryCell = ({
  artifact,
  taskId,
  downloading,
  onOpen,
  onDownload,
}: {
  artifact: Artifact;
  taskId?: string;
  downloading: boolean;
  onOpen?: () => void;
  onDownload?: (path: string) => void;
}) => {
  const color = fileTypeColor(artifact.path);
  const Icon = fileTypeIcon(artifact.path);
  const isImage = previewKind(artifact.path) === "image";

  return (
    <div
      role="button"
      tabIndex={0}
      title={artifact.path}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen?.();
        }
      }}
      className={cn(
        "group/row hover:bg-accent/50 flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition-colors outline-none",
        downloading && "opacity-70",
      )}
    >
      {isImage && taskId ? (
        <span className="border-border/40 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border">
          <ArtifactThumb
            taskId={taskId}
            path={artifact.path}
            fallback={<Icon className={cn("size-5", FILE_GLYPH_CLASS[color])} />}
          />
        </span>
      ) : (
        <span className={cn("flex size-9 shrink-0 items-center justify-center", FILE_GLYPH_CLASS[color])}>
          <Icon className="size-5" />
        </span>
      )}

      <NameMeta artifact={artifact} />

      <span className="flex shrink-0 items-center">
        {onDownload && <DownloadButton path={artifact.path} downloading={downloading} onDownload={onDownload} />}
        <ChevronRight className="text-muted-foreground/60 size-4 shrink-0" aria-hidden />
      </span>
    </div>
  );
};

/**
 * 单文件特征行 —— 只有一个交付物时,多列没意义且独占一格会留白 → 抬成一张紧凑的特征卡
 * (中性底大字形 / 图片大缩略图 + 「打开预览 ›」CTA),给主交付分量,同时避免右侧空置。
 */
const FeaturedRow = ({
  artifact,
  taskId,
  downloading,
  onOpen,
  onDownload,
}: {
  artifact: Artifact;
  taskId?: string;
  downloading: boolean;
  onOpen?: () => void;
  onDownload?: (path: string) => void;
}) => {
  const color = fileTypeColor(artifact.path);
  const Icon = fileTypeIcon(artifact.path);
  const isImage = previewKind(artifact.path) === "image";

  return (
    <div
      role="button"
      tabIndex={0}
      title={artifact.path}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen?.();
        }
      }}
      className={cn(
        "group/row border-border/50 bg-muted/30 hover:bg-muted/50 flex max-w-md cursor-pointer items-center gap-3.5 rounded-xl border p-2 transition-colors outline-none",
        downloading && "opacity-70",
      )}
    >
      {isImage && taskId ? (
        <span className="border-border/40 flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border">
          <ArtifactThumb
            taskId={taskId}
            path={artifact.path}
            fallback={<Icon className={cn("size-5.5", FILE_GLYPH_CLASS[color])} />}
          />
        </span>
      ) : (
        <span
          className={cn(
            "bg-muted/60 flex size-12 shrink-0 items-center justify-center rounded-lg",
            FILE_GLYPH_CLASS[color],
          )}
        >
          <Icon className="size-5.5" />
        </span>
      )}

      <NameMeta artifact={artifact} bold />

      {onDownload && <DownloadButton path={artifact.path} downloading={downloading} onDownload={onDownload} />}
    </div>
  );
};

/** 骨架格 —— input 流式阶段占位,二段形态与真实格一致。 */
const CellSkeleton = () => (
  <div className="flex items-center gap-3 px-2 py-2">
    <div className="bg-muted-foreground/15 size-9 shrink-0 animate-pulse rounded-md" />
    <div className="flex flex-1 flex-col gap-1.5">
      <div className="bg-muted-foreground/15 h-3 w-1/2 animate-pulse rounded" />
      <div className="bg-muted-foreground/15 h-2 w-1/4 animate-pulse rounded" />
    </div>
  </div>
);

/** summary 未到时占位。 */
const SummarySkeleton = () => (
  <div className="flex flex-col gap-2 py-1">
    <Shimmer className="h-4 w-3/4">{""}</Shimmer>
    <Shimmer className="h-4 w-1/2">{""}</Shimmer>
  </div>
);

/** 后续建议 chip 列表 —— 渲染在交付物下方,点击直接作为用户消息发送。 */
const SuggestionChips = ({ suggestions }: { suggestions: CompleteSuggestion[] }) => {
  const { t } = useTranslation("task");
  const chat = useChatActions();
  if (suggestions.length === 0) return null;
  return (
    <div className="border-border/60 mt-3 border-t pt-3">
      <div className="text-muted-foreground/70 mb-1.5 px-0.5 text-xs font-medium">{t("complete.suggestions")}</div>
      <div className="flex flex-col">
        {suggestions.map((s, i) => (
          <button
            key={i}
            type="button"
            disabled={!chat}
            onClick={() => chat?.sendMessage(s.message)}
            className={cn(
              "group focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2 rounded-md py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed",
              s.primary ? "text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ArrowRight className="text-muted-foreground/40 size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:text-current" />
            <span>{s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};

/** 交付失败 / 被拒 —— 自然内联(destructive),携带真实原因,不套大卡。 */
const CompleteError = ({ message }: { message: string }) => {
  const { t } = useTranslation("task");
  return (
    <div className="text-muted-foreground flex gap-2 py-1 text-sm leading-snug">
      <TriangleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <span className="text-destructive block text-xs font-semibold">{t("complete.errorTitle")}</span>
        <span className="line-clamp-3 break-words" title={message}>
          {message}
        </span>
      </div>
    </div>
  );
};

export const CompleteInlineComponent = ({ part }: ToolInlineComponentProps) => {
  const { t } = useTranslation("task");
  const { openDeliverables } = useToolActions();

  const [expanded, setExpanded] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);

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
  const taskId = output?.taskId;
  const artifacts = useMemo(() => output?.artifacts ?? [], [output]);

  const openPreview = useCallback(
    (path: string) => {
      if (taskId) openDeliverables({ taskId, previewPath: path });
    },
    [taskId, openDeliverables],
  );

  const handleDownload = useCallback(
    async (path: string) => {
      if (!taskId) return;
      setDownloadingPath(path);
      try {
        await downloadArtifact(taskId, path, artifactBasename(path));
      } catch {
        toast.error(t("workspace.artifact.downloadFailed"));
      } finally {
        setDownloadingPath(null);
      }
    },
    [taskId, t],
  );

  const handleDownloadAll = useCallback(async () => {
    if (!taskId) return;
    setDownloadingAll(true);
    try {
      for (const a of artifacts) {
        await downloadArtifact(taskId, a.path, artifactBasename(a.path));
      }
    } catch {
      toast.error(t("workspace.artifact.downloadFailed"));
    } finally {
      setDownloadingAll(false);
    }
  }, [taskId, artifacts, t]);

  // 错误状态 — 早返回
  if (part.state === "output-error" || part.state === "output-denied") {
    return (
      <CompleteError
        message={
          part.state === "output-denied" ? t("complete.denied") : (getPartErrorText(part) ?? t("complete.error"))
        }
      />
    );
  }
  if (part.state === "output-available" && !part.output) {
    return <CompleteError message={t("complete.empty")} />;
  }

  const skipped = output?.skipped ?? [];
  const streaming = !output;
  const count = streaming ? (input.paths?.length ?? 0) : artifacts.length;
  const totalSize = artifacts.reduce((sum, a) => sum + (a.size || 0), 0);

  // 面板头 meta:文件数(+总大小)· N 项跳过
  const metaParts: string[] = [];
  if (count > 0) {
    metaParts.push(
      !streaming && totalSize > 0
        ? t("complete.meta", { count, size: formatFileSize(totalSize) })
        : t("complete.metaFiles", { count }),
    );
  }
  if (skipped.length > 0) metaParts.push(t("complete.skippedMeta", { count: skipped.length }));
  const meta = metaParts.join(" · ");

  const canInlineExpand = count <= INLINE_EXPAND_MAX;
  const shown = expanded ? artifacts : artifacts.slice(0, INLINE_DEFAULT);
  const skeletonCount = Math.min(count || 1, INLINE_DEFAULT);
  const hasFooter = !streaming && count > INLINE_DEFAULT;

  // root 拦下冒泡(neutralize message-part 的整卡点击),并把继承的 cursor-pointer 复位。
  return (
    <div className="flex cursor-auto flex-col" onClick={(e) => e.stopPropagation()}>
      {/* 结论:summary 全文,流式阶段占位 */}
      <div className="py-1 text-sm leading-relaxed">
        {!input.summary ? (
          <SummarySkeleton />
        ) : (
          <div className="text-foreground break-words whitespace-pre-wrap">{input.summary}</div>
        )}
      </div>

      {/* 成果物:无外框,一道分隔线 + 轻标签接续 summary,读成同一次输出的下半段 */}
      {count > 0 && (
        <div className="border-border/60 mt-2.5 border-t pt-3">
          {/* 头部:交付物 · 数量/大小 · 下载全部(句式化,无 wash / 无大写印章) */}
          <div className="flex items-center gap-2 px-0.5 pb-1.5 text-xs">
            <span className="text-foreground font-semibold">{t("complete.deliverables")}</span>
            {meta && (
              <>
                <span className="bg-muted-foreground/40 size-0.5 rounded-full" />
                <span className="text-muted-foreground tabular-nums">{meta}</span>
              </>
            )}
            <span className="flex-1" />
            {taskId && count > 1 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                disabled={downloadingAll}
                className="text-muted-foreground hover:text-foreground hover:bg-accent/60 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition disabled:opacity-50"
              >
                <Download className="size-3.5" />
                {t("complete.downloadAll")}
              </button>
            )}
          </div>

          {/* 主体:单文件 → 特征行;多文件 → 自适应多列栅格 */}
          {streaming ? (
            <div className={cn("grid gap-0.5", GRID_COLS)}>
              {Array.from({ length: skeletonCount }, (_, i) => (
                <CellSkeleton key={i} />
              ))}
            </div>
          ) : count === 1 ? (
            <FeaturedRow
              artifact={artifacts[0]}
              taskId={taskId}
              downloading={downloadingPath === artifacts[0].path}
              onOpen={() => openPreview(artifacts[0].path)}
              onDownload={handleDownload}
            />
          ) : (
            <div className={cn("grid gap-0.5", GRID_COLS)}>
              {shown.map((artifact) => (
                <DeliveryCell
                  key={artifact.path}
                  artifact={artifact}
                  taskId={taskId}
                  downloading={downloadingPath === artifact.path}
                  onOpen={() => openPreview(artifact.path)}
                  onDownload={handleDownload}
                />
              ))}
            </div>
          )}

          {/* 尾部:展开 / 收起 / 导面板 */}
          {hasFooter && (
            <div className="px-0.5 pt-2">
              {!canInlineExpand ? (
                <button
                  type="button"
                  onClick={() => taskId && openDeliverables({ taskId, previewPath: null })}
                  className="text-primary inline-flex cursor-pointer items-center gap-1 text-xs transition hover:underline"
                >
                  {t("complete.viewAllInPanel", { count })}
                  <ChevronRight className="size-3.5" />
                </button>
              ) : expanded ? (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-xs transition"
                >
                  {t("complete.collapse")}
                  <ChevronUp className="size-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setExpanded(true)}
                  className="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-xs transition"
                >
                  {t("complete.expandRest", { count: count - INLINE_DEFAULT })}
                  <ChevronDown className="size-3.5" />
                </button>
              )}
            </div>
          )}

        </div>
      )}

      {/* 部分交付警告 —— count=0 时(全部跳过)仍需显示,保持在 artifacts 区块外 */}
      {skipped.length > 0 && (
        <div className="mt-2 text-xs">
          <span className="text-warning inline-flex items-center gap-1.5">
            <span className="bg-warning size-1.5 rounded-full" />
            {t("complete.skippedTitle", { count: skipped.length })}
          </span>
          <ul className="border-warning/30 bg-warning/5 mt-1.5 grid list-none gap-1 rounded-lg border px-3 py-2">
            {skipped.map((s, i) => (
              <li key={i} className="text-foreground/80 flex gap-2">
                <code className="text-foreground font-mono">{s.path}</code>
                <span className="text-muted-foreground">— {s.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 后续建议 chips —— 始终最后渲染,仅在 output 到达后出现(避免流式阶段闪烁) */}
      {output && input.suggestions && input.suggestions.length > 0 && (
        <SuggestionChips suggestions={input.suggestions} />
      )}
    </div>
  );
};
