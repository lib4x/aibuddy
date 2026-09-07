"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronUp, Download, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { ToolInlineComponentProps } from "@aibuddy/common";
import type { Artifact, CompleteInput, CompleteOutput } from "@aibuddy/common/tools/complete.tool";

import { fileBasename, fileTypeColor, fileTypeIcon, formatFileSize, previewKind } from "@/lib/file-format";
import type { FileTypeColor } from "@/lib/file-format";
import { cn } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { getPartErrorText } from "@/components/ai-elements/tool-view";
import { useToolActions } from "@/stores/tool-store";
import { artifactBasename, downloadArtifact, fetchArtifactObjectUrl } from "@/tools/components/artifact-utils";

/** 直出的文件数;2 列布局下取 4(2×2 铺满,不留奇数尾),超出折进「展开」。 */
const INLINE_DEFAULT = 4;
/** 就地展开上限;再多则一屏铺不下,导去成果面板而非在流里堆一长列。 */
const INLINE_EXPAND_MAX = 8;

/**
 * 类型色 → 图标字形 / 类型标签的文字色(全字面量,JIT 可静态收集)。color 族由 lib/file-format 的
 * fileTypeColor 给出;色板见 tailwind-theme.css 的 file-* 分类色。**颜色只落在字形与类型标签**,
 * 图标底统一走中性(bg-muted)——避免一排彩色块的噪声,靠 office 惯例色区分类型(lucide 单线字形分不出)。
 */
const FILE_GLYPH: Record<FileTypeColor, string> = {
  word: "text-file-word",
  excel: "text-file-excel",
  ppt: "text-file-ppt",
  pdf: "text-file-pdf",
  md: "text-file-md",
  code: "text-file-code",
  image: "text-file-image",
  archive: "text-file-archive",
  json: "text-file-json",
  default: "text-file-default",
};

/** basename → { 语幹, 拓展名 }。拓展名带前导点、常驻不截;dotfile(如 `.env`)整体作语幹。 */
function splitName(path: string): { stem: string; ext: string } {
  const base = fileBasename(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? { stem: base.slice(0, dot), ext: base.slice(dot) } : { stem: base, ext: "" };
}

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

/**
 * 交付物富行 —— 二段式:名(拓展名常驻) + 「类型 · 大小」副行;左侧中性底 + 类型色字形图标
 * (图片出缩略图),右侧 hover 出下载。整行点击打开成果面板预览;下载是次级动作(stopPropagation)。
 */
const DeliveryRow = ({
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
  const { t } = useTranslation("task");
  const color = fileTypeColor(artifact.path);
  const Icon = fileTypeIcon(artifact.path);
  const { stem, ext } = splitName(artifact.path);
  const isImage = previewKind(artifact.path) === "image";
  const glyph = <Icon className="size-4.5" />;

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
      <span
        className={cn(
          "border-border/50 bg-muted/50 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border",
          FILE_GLYPH[color],
        )}
      >
        {isImage && taskId ? <ArtifactThumb taskId={taskId} path={artifact.path} fallback={glyph} /> : glyph}
      </span>

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-foreground flex min-w-0 items-baseline text-sm font-medium">
          <span className="truncate">{stem}</span>
          {ext && <span className="text-foreground/70 shrink-0">{ext}</span>}
        </span>
        <span className="text-2xs text-muted-foreground flex items-center gap-1.5">
          <span className={cn("font-medium", FILE_GLYPH[color])}>{t(`complete.kind.${color}`)}</span>
          <span className="bg-muted-foreground/40 size-0.5 rounded-full" />
          <span className="tabular-nums">{formatFileSize(artifact.size)}</span>
        </span>
      </span>

      {onDownload && (
        <button
          type="button"
          aria-label={t("workspace.artifact.download")}
          disabled={downloading}
          onClick={(e) => {
            e.stopPropagation();
            if (!downloading) onDownload(artifact.path);
          }}
          className="text-muted-foreground hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-md opacity-0 transition group-hover/row:opacity-100"
        >
          <Download className="size-4" />
        </button>
      )}
    </div>
  );
};

/** 骨架行 —— input 流式阶段占位,二段形态与真实行一致。 */
const RowSkeleton = () => (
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

      {/* 成果物:成框的交付物面板(有头有尾) */}
      {count > 0 && (
        <div className="border-border/50 bg-foreground/[0.025] mt-2.5 overflow-hidden rounded-xl border">
          {/* 头部:交付物 · 数量/大小 · 下载全部 */}
          <div className="flex items-center gap-2 px-3 py-2">
            <span className="text-2xs text-muted-foreground font-semibold tracking-wide uppercase">
              {t("complete.deliverables")}
            </span>
            {meta && <span className="text-2xs text-muted-foreground/80 tabular-nums">{meta}</span>}
            <span className="flex-1" />
            {taskId && count > 1 && (
              <button
                type="button"
                onClick={handleDownloadAll}
                disabled={downloadingAll}
                className="text-2xs text-muted-foreground hover:text-foreground hover:bg-accent/60 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 transition disabled:opacity-50"
              >
                <Download className="size-3.5" />
                {t("complete.downloadAll")}
              </button>
            )}
          </div>

          <div className="bg-border/50 h-px" />

          {/* 富行列表 —— 一行 2 个 */}
          <div className="grid grid-cols-2 gap-1 p-1">
            {streaming
              ? Array.from({ length: skeletonCount }, (_, i) => <RowSkeleton key={i} />)
              : shown.map((artifact) => (
                  <DeliveryRow
                    key={artifact.path}
                    artifact={artifact}
                    taskId={taskId}
                    downloading={downloadingPath === artifact.path}
                    onOpen={() => openPreview(artifact.path)}
                    onDownload={handleDownload}
                  />
                ))}
          </div>

          {/* 尾部:展开 / 收起 / 导面板 */}
          {hasFooter && (
            <>
              <div className="bg-border/50 h-px" />
              <div className="px-3 py-2">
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
            </>
          )}
        </div>
      )}

      {/* 部分交付:克制的 warning 提示,可列出路径与原因 */}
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
    </div>
  );
};
