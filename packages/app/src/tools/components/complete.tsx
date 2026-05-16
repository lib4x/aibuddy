"use client";

import { useCallback, useMemo, useState } from "react";
import { Download, Package } from "lucide-react";
import { toast } from "sonner";

import type { ToolInlineComponentProps } from "@zapvol/common";
import type { CompleteInput, CompleteOutput } from "@zapvol/common/tools/complete.tool";

import { cn } from "@/lib/utils";
import type { AttachmentData } from "@/components/ai-elements/attachments";
import { Attachment, AttachmentInfo, AttachmentPreview, Attachments } from "@/components/ai-elements/attachments";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { getAuthToken } from "@/api/auth-token";

const EXT_MEDIA_TYPE_MAP: Record<string, string> = {
  // 图片
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  // 文档
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // 表格
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  // 演示文稿
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // 文本/代码
  txt: "text/plain",
  md: "text/markdown",
  js: "text/javascript",
  ts: "text/typescript",
  jsx: "text/javascript",
  tsx: "text/typescript",
  html: "text/html",
  css: "text/css",
  json: "application/json",
  xml: "application/xml",
  // 音频
  mp3: "audio/mpeg",
  wav: "audio/wav",
  // 视频
  mp4: "video/mp4",
  webm: "video/webm",
};

function toAttachment(path: string, index: number): AttachmentData {
  const parts = path.split(/[/\\]/);
  const filename = parts[parts.length - 1] || path;
  const ext = filename.split(".").pop()?.toLowerCase();

  return {
    id: `artifact-${index}`,
    type: "file" as const,
    url: "",
    mediaType: (ext && EXT_MEDIA_TYPE_MAP[ext]) || "application/octet-stream",
    filename,
  };
}

/** 将字节数格式化为可读大小 */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 从沙箱路径下载文件：请求任务 artifact 接口并触发浏览器下载
 */
async function downloadArtifact(taskId: string, path: string, filename: string): Promise<void> {
  const url = `/api/tasks/${taskId}/artifact?path=${encodeURIComponent(path)}`;
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(url, { headers });
  if (!response.ok) {
    const message = response.status === 404 ? "文件不存在或无权访问" : "下载失败";
    throw new Error(message);
  }

  const blob = await response.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * 共享的骨架屏占位
 */
const CompleteSkeleton = () => (
  <div className="flex flex-col gap-2 py-1">
    <Shimmer className="h-4 w-3/4">""</Shimmer>
    <Shimmer className="h-4 w-1/2">""</Shimmer>
  </div>
);

/** 骨架路径卡片 */
const PathSkeleton = ({ count }: { count: number }) => (
  <Attachments variant="list" className="mt-3 grid grid-cols-2 gap-1.5 bg-transparent">
    {Array.from({ length: count }, (_, index) => (
      <Attachment
        key={index}
        data={toAttachment("generating-file...", index)}
        className={cn(
          "group/artifact relative overflow-hidden rounded-lg border",
          "border-border/60 bg-muted/30",
          "flex min-h-[40px] items-center gap-2.5 px-2.5 py-2",
          "pointer-events-none animate-pulse opacity-60",
        )}
      >
        <AttachmentPreview className="[&>svg]:text-muted-foreground! size-4 shrink-0 bg-transparent!" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="bg-muted-foreground/20 h-3 w-20 rounded" />
        </div>
      </Attachment>
    ))}
  </Attachments>
);

/**
 * 从 part 中解析出可展示的错误文案（与 AI SDK 约定：output-error 时可能有 errorText）
 */
function getPartErrorText(part: ToolInlineComponentProps["part"]): string | undefined {
  const p = part as { errorText?: string; error?: unknown };
  if (typeof p.errorText === "string" && p.errorText.trim()) return p.errorText.trim();
  if (p.error != null) {
    if (typeof p.error === "string") return p.error;
    if (p.error instanceof Error) return p.error.message;
    if (typeof (p.error as { message?: string })?.message === "string") return (p.error as { message: string }).message;
  }
  return undefined;
}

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

  const handleDownload = useCallback(
    async (path: string) => {
      if (!output?.taskId) return;
      const segments = path.replace(/\\/g, "/").split("/").filter(Boolean);
      const filename = segments[segments.length - 1] || path;
      setDownloadingPath(path);
      try {
        await downloadArtifact(output.taskId, path, filename);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "下载失败";
        toast.error(msg);
      } finally {
        setDownloadingPath(null);
      }
    },
    [output?.taskId],
  );

  // 错误状态 — 早返回
  if (part.state === "output-error" || part.state === "output-denied") {
    return <CompleteErrorComponent error={part.state === "output-denied" ? "交付被拒绝" : getPartErrorText(part)} />;
  }
  if (part.state === "output-available" && !part.output) {
    return <CompleteErrorComponent error="返回数据为空" />;
  }

  const skipped = output?.skipped ?? [];
  const pathCount = input.paths?.length ?? 0;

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

      {/* Paths — input 阶段随 paths 流入逐步展示骨架，output-available 后渲染真实 artifact */}
      {output
        ? (output.artifacts ?? []).length > 0 && (
            <Attachments variant="list" className="mt-3 grid grid-cols-2 gap-1.5 bg-transparent">
              {(output.artifacts ?? []).map((artifact, index) => {
                const attachmentData = toAttachment(artifact.path, index);
                return (
                  <Attachment
                    key={index}
                    data={attachmentData}
                    className={cn(
                      "group/artifact relative cursor-pointer overflow-hidden rounded-lg border transition-all duration-200",
                      "border-border/60 bg-muted/30 hover:bg-accent/60 active:bg-accent/80",
                      "flex min-h-[40px] items-center gap-2.5 px-2.5 py-2",
                      downloadingPath === artifact.path && "pointer-events-none opacity-70",
                    )}
                    onClick={() => {
                      if (downloadingPath === artifact.path) return;
                      void handleDownload(artifact.path);
                    }}
                  >
                    <AttachmentPreview className="[&>svg]:text-muted-foreground! size-4 shrink-0 bg-transparent!" />
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <AttachmentInfo showMediaType={false} className="text-[12px] leading-tight font-medium" />
                      <span className="text-muted-foreground text-[11px] leading-tight">
                        {formatFileSize(artifact.size)}
                        {artifact.modifiedAt != null && (
                          <>
                            {" · "}
                            {new Date(artifact.modifiedAt).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </>
                        )}
                      </span>
                    </div>
                    <div className="pointer-events-none flex shrink-0 translate-x-1 items-center opacity-0 transition-all duration-200 group-hover/artifact:translate-x-0 group-hover/artifact:opacity-60">
                      <Download className="size-3.5" />
                    </div>
                  </Attachment>
                );
              })}
            </Attachments>
          )
        : pathCount > 0 && <PathSkeleton count={pathCount} />}
    </div>
  );
};
