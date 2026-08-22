import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Download, Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { useDeliverablesClient } from "@/context/service-context";
import { downloadDeliverable } from "@/tools/components/artifact-preview";

import { FILE_TYPE_CONFIG, formatBytes, relativeTimeKey } from "./data";
import type { StorageFile } from "./data";

interface FileGridProps {
  files: StorageFile[];
  selectedFileId: string | null;
  onSelectFile: (file: StorageFile) => void;
}

/**
 * 画廊视图 —— 统一缩略图卡片网格。图片类懒加载真实缩略图(进入视口时才取 blob),其余类型
 * 渲染带扩展名角标的类型瓦片。每张卡:预览区 + 文件名(mono)+ 来源 / 大小。单击打开全框预览。
 */
export function FileGrid({ files, selectedFileId, onSelectFile }: FileGridProps) {
  const { t } = useTranslation("deliverables");

  if (files.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("page.noFilesFound")}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {files.map((file) => (
        <GalleryCard
          key={file.id}
          file={file}
          selected={selectedFileId === file.id}
          onSelect={() => onSelectFile(file)}
        />
      ))}
    </div>
  );
}

function GalleryCard({ file, selected, onSelect }: { file: StorageFile; selected: boolean; onSelect: () => void }) {
  const { t } = useTranslation("deliverables");
  const client = useDeliverablesClient();
  const cfg = FILE_TYPE_CONFIG[file.fileType];
  const ext = file.name.split(".").pop();
  const showExt = Boolean(ext) && ext !== file.name;
  const rel = relativeTimeKey(file.updatedAt, Date.now());
  const source = file.source || t("group.badgeUnknown");

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "bg-card group flex cursor-pointer flex-col overflow-hidden rounded-lg border text-left transition-all hover:-translate-y-0.5 hover:shadow-sm",
        selected ? "border-primary ring-primary/15 ring-2" : "border-border/60 hover:border-border",
      )}
    >
      <div className="bg-muted/45 border-border/50 relative flex aspect-[4/3] items-center justify-center overflow-hidden border-b">
        {file.fileType === "image" ? (
          <ImageThumb id={file.id} name={file.name} fallback={<cfg.icon className={cn("size-9", cfg.className)} />} />
        ) : (
          <TypePreview
            fileType={file.fileType}
            size={file.size}
            icon={<cfg.icon className={cn("size-10", cfg.className)} />}
          />
        )}
        {showExt && (
          <span className="border-border/60 bg-card text-muted-foreground text-2xs absolute top-2 left-2 rounded-sm border px-1.5 py-px font-mono font-semibold tracking-wide uppercase">
            {ext}
          </span>
        )}
        <button
          type="button"
          aria-label={t("sheet.download")}
          title={t("sheet.download")}
          onClick={(e) => {
            e.stopPropagation();
            void downloadDeliverable(client, file.id, file.name).catch(() => toast.error(t("sheet.downloadFailed")));
          }}
          className="bg-background/90 text-muted-foreground hover:text-foreground hover:bg-background border-border/70 absolute top-2 right-2 flex size-7 cursor-pointer items-center justify-center rounded-sm border opacity-0 shadow-sm backdrop-blur transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Download className="size-3.5" />
        </button>
        <div className="absolute inset-x-0 bottom-0 flex translate-y-2 justify-center pb-3 opacity-0 transition-all group-hover:translate-y-0 group-hover:opacity-100">
          <span className="bg-primary text-primary-foreground inline-flex h-8 items-center gap-1.5 rounded-sm px-3 text-xs font-medium shadow-sm">
            <Eye className="size-3.5" />
            {t("group.previewResult")}
          </span>
        </div>
      </div>

      <div className="min-w-0 px-3.5 py-3">
        <div className="line-clamp-2 min-h-8 font-mono text-xs leading-4 font-medium">{file.name}</div>
        <div className="text-muted-foreground text-2xs mt-2 flex items-center gap-2">
          <span className="border-border/60 bg-muted/45 rounded-sm border px-1.5 py-px">
            {t(`fileType.${file.fileType}`)}
          </span>
          <span className="font-mono tabular-nums">{formatBytes(file.size)}</span>
          <span className="ml-auto tabular-nums">{t(`relativeTime.${rel.key}`, { count: rel.count })}</span>
        </div>
        <div className="border-border/50 mt-3 flex items-center gap-2 border-t pt-2.5">
          <span className="bg-success size-1.5 shrink-0 rounded-full" />
          <span className="text-muted-foreground min-w-0 truncate text-xs">{source}</span>
        </div>
      </div>
    </div>
  );
}

function TypePreview({ fileType, size, icon }: { fileType: StorageFile["fileType"]; size: number; icon: ReactNode }) {
  if (fileType === "code") {
    return (
      <div className="flex w-3/4 max-w-52 flex-col gap-2">
        <div className="bg-foreground/15 h-2 w-2/3 rounded-sm" />
        <div className="bg-foreground/10 h-2 w-full rounded-sm" />
        <div className="bg-foreground/10 h-2 w-5/6 rounded-sm" />
        <div className="bg-foreground/15 h-2 w-1/2 rounded-sm" />
      </div>
    );
  }

  if (fileType === "document") {
    return (
      <div className="border-border/70 bg-card flex h-28 w-20 flex-col gap-2 rounded-sm border p-3 shadow-sm">
        <div className="mb-1 flex justify-center">{icon}</div>
        <div className="bg-foreground/10 h-1.5 w-full rounded-sm" />
        <div className="bg-foreground/10 h-1.5 w-4/5 rounded-sm" />
        <div className="bg-foreground/10 h-1.5 w-2/3 rounded-sm" />
      </div>
    );
  }

  if (fileType === "archive") {
    return (
      <div className="border-border/70 bg-card flex h-24 w-24 flex-col items-center justify-center gap-2 rounded-sm border shadow-sm">
        {icon}
        <div className="text-muted-foreground text-2xs font-mono">{formatBytes(size)}</div>
      </div>
    );
  }

  return (
    <div className="border-border/70 bg-card flex size-24 items-center justify-center rounded-sm border shadow-sm">
      {icon}
    </div>
  );
}

/**
 * Lazy image thumbnail — fetches the auth'd blob object URL only once the card scrolls into view,
 * so switching to the gallery doesn't fire dozens of parallel reads. Revokes the object URL on
 * unmount. Falls back to the typed icon while loading or on error.
 */
function ImageThumb({ id, name, fallback }: { id: string; name: string; fallback: ReactNode }) {
  const client = useDeliverablesClient();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    client
      .rawObjectUrl(id)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        objectUrl = u;
        setUrl(u);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [visible, client, id]);

  return (
    <div ref={ref} className="size-full">
      {url && !failed ? (
        <img src={url} alt={name} className="size-full object-cover" />
      ) : (
        <div className="flex size-full items-center justify-center">{fallback}</div>
      )}
    </div>
  );
}
