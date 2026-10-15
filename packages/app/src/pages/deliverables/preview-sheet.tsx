import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useDeliverablesClient } from "@/context/service-context";
import { ArtifactPreview, downloadDeliverable } from "@/tools/components/artifact-preview";
import { artifactBasename, formatArtifactSize, previewKind } from "@/tools/components/artifact-utils";

import { detectFileType, FILE_TYPE_CONFIG, hostPath } from "./data";

/**
 * 全框预览 sheet —— /deliverables 的唯一预览入口(替代原常驻侧栏)。单击文件行/缩略图打开;
 * 内容渲染复用任务面板同款 ArtifactPreview(图片 / md / html / 下载回退)。前后翻遍历当前可见
 * 文件(按 id,全局唯一;path 会跨任务重名),不支持的类型在 sheet 内降级为"暂不支持 + 下载"。
 */
interface PreviewSheetProps {
  /** Currently visible files, in display order — drives prev/next traversal. */
  files: DeliveryArtifactListItem[];
  activeId: string | null;
  onNavigate: (id: string) => void;
  onClose: () => void;
}

export function DeliverablePreviewSheet({ files, activeId, onNavigate, onClose }: PreviewSheetProps) {
  const { t } = useTranslation("deliverables");
  const client = useDeliverablesClient();

  const index = files.findIndex((f) => f.id === activeId);
  const selected = index >= 0 ? files[index] : null;

  const goRelative = (delta: number) => {
    if (files.length < 2 || index < 0) return;
    onNavigate(files[(index + delta + files.length) % files.length].id);
  };

  const kind = selected ? previewKind(artifactBasename(selected.path)) : null;
  const Icon = selected ? FILE_TYPE_CONFIG[detectFileType(artifactBasename(selected.path))].icon : null;
  const sourcePath = selected ? hostPath(selected.hostKind, selected.hostId) : null;

  return (
    <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex h-[calc(100svh-24px)] w-[calc(100vw-24px)] max-w-none flex-col gap-0 overflow-hidden rounded-lg p-0 sm:max-w-none"
      >
        {selected && kind && Icon ? (
          <>
            <div className="border-border/60 flex h-12 shrink-0 items-center gap-3 border-b pr-2 pl-4">
              <Icon className="text-muted-foreground size-4 shrink-0" />
              <DialogTitle className="truncate text-sm font-medium">{artifactBasename(selected.path)}</DialogTitle>
              {selected.hostTitle && sourcePath && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <Link
                    to={sourcePath}
                    onClick={onClose}
                    className="text-muted-foreground hover:text-foreground hidden max-w-60 shrink-0 truncate text-xs transition-colors sm:block"
                  >
                    {selected.hostTitle}
                  </Link>
                </>
              )}
              <span className="flex-1" />
              {files.length > 1 && (
                <span className="text-muted-foreground/70 px-1 text-xs tabular-nums">
                  {index + 1} / {files.length}
                </span>
              )}
              <SheetIconBtn
                label={t("sheet.download")}
                variant="primary"
                onClick={() =>
                  void downloadDeliverable(client, selected.id, artifactBasename(selected.path)).catch(() =>
                    toast.error(t("sheet.downloadFailed")),
                  )
                }
              >
                <Download className="size-4" />
              </SheetIconBtn>
              <SheetIconBtn label={t("sheet.close")} onClick={onClose}>
                <X className="size-4" />
              </SheetIconBtn>
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* Prev/next live in fixed side gutters (not overlaid) so they never cover the
                  content — the doc renderer spans full width, so an overlaid button would sit
                  on top of the text. Gutters only exist when there's more than one file. */}
              {files.length > 1 && (
                <div className="flex w-14 shrink-0 items-center justify-center">
                  <PreviewNavButton label={t("sheet.prev")} onClick={() => goRelative(-1)}>
                    <ChevronLeft className="size-5" />
                  </PreviewNavButton>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-hidden">
                {/* No summary here — it lives on the list card; the top bar already carries file + task. */}
                <ArtifactPreview key={selected.id} artifact={selected} kind={kind} sourceSummary={null} />
              </div>
              {files.length > 1 && (
                <div className="flex w-14 shrink-0 items-center justify-center">
                  <PreviewNavButton label={t("sheet.next")} onClick={() => goRelative(1)}>
                    <ChevronRight className="size-5" />
                  </PreviewNavButton>
                </div>
              )}
            </div>

            <div className="border-border/60 text-muted-foreground flex h-9 shrink-0 items-center gap-3 border-t px-4 text-xs tabular-nums">
              <span>{formatArtifactSize(selected.size)}</span>
              {selected.mediaType && <span className="font-mono">{selected.mediaType}</span>}
            </div>
          </>
        ) : (
          // Open with a stale/missing id — keep an accessible title so Radix doesn't warn.
          <DialogTitle className="sr-only">{t("sheet.title")}</DialogTitle>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SheetIconBtn({
  label,
  onClick,
  variant = "ghost",
  children,
}: {
  label: string;
  onClick: () => void;
  variant?: "ghost" | "primary";
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors",
        variant === "primary"
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : "text-muted-foreground hover:text-foreground hover:bg-accent/50",
      )}
    >
      {children}
    </button>
  );
}

function PreviewNavButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50 border-border/70 flex size-10 cursor-pointer items-center justify-center rounded-sm border shadow-sm transition-colors"
    >
      {children}
    </button>
  );
}
