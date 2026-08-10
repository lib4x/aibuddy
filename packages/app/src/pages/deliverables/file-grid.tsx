import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { useDeliverablesClient } from "@/context/service-context";

import { FILE_TYPE_CONFIG, formatBytes, StorageFile } from "./data";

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
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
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
  const cfg = FILE_TYPE_CONFIG[file.fileType];
  const ext = file.name.split(".").pop();
  const showExt = Boolean(ext) && ext !== file.name;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        "bg-card group flex flex-col overflow-hidden rounded-xl border text-left transition-all hover:-translate-y-0.5",
        selected ? "border-primary" : "border-border/60 hover:border-border",
      )}
    >
      {/* preview */}
      <div className="bg-muted/50 border-border/50 relative flex h-28 items-center justify-center overflow-hidden border-b">
        {file.fileType === "image" ? (
          <ImageThumb id={file.id} name={file.name} fallback={<cfg.icon className={cn("size-9", cfg.className)} />} />
        ) : (
          <cfg.icon className={cn("size-9", cfg.className)} />
        )}
        {showExt && (
          <span className="border-border/60 bg-card text-muted-foreground text-2xs absolute top-2 left-2 rounded border px-1.5 py-px font-mono font-semibold tracking-wide uppercase">
            {ext}
          </span>
        )}
      </div>
      {/* meta */}
      <div className="min-w-0 px-3 py-2.5">
        <div className="truncate font-mono text-xs">{file.name}</div>
        <div className="mt-1 flex items-center justify-between gap-2">
          {file.source ? (
            <span className="text-muted-foreground text-2xs min-w-0 truncate">{file.source}</span>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground/70 text-2xs shrink-0 font-mono tabular-nums">
            {formatBytes(file.size)}
          </span>
        </div>
      </div>
    </button>
  );
}

/**
 * Lazy image thumbnail — fetches the auth'd blob object URL only once the card scrolls into view,
 * so switching to the gallery doesn't fire dozens of parallel reads. Revokes the object URL on
 * unmount. Falls back to the typed icon while loading or on error.
 */
function ImageThumb({ id, name, fallback }: { id: string; name: string; fallback: React.ReactNode }) {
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
