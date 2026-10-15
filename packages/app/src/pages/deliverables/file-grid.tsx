import { Download, Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useDeliverablesClient } from "@/context/service-context";
import { downloadDeliverable } from "@/tools/components/artifact-preview";

import { formatBytes, relativeTimeKey } from "./data";
import type { StorageFile } from "./data";
import { FileCover } from "./file-cover";

interface FileGridProps {
  now: number;
  files: StorageFile[];
  selectedFileId: string | null;
  onSelectFile: (file: StorageFile) => void;
}

export function FileGrid({ files, selectedFileId, onSelectFile, now }: FileGridProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {files.map((file) => (
        <GalleryCard
          now={now}
          key={file.id}
          file={file}
          selected={selectedFileId === file.id}
          onSelect={() => onSelectFile(file)}
        />
      ))}
    </div>
  );
}

function GalleryCard({
  file,
  selected,
  onSelect,
  now,
}: {
  file: StorageFile;
  selected: boolean;
  onSelect: () => void;
  now: number;
}) {
  const { t } = useTranslation("deliverables");
  const client = useDeliverablesClient();
  const rel = relativeTimeKey(file.updatedAt, now);

  return (
    <article
      className={cn(
        "card group flex min-w-0 flex-col overflow-hidden rounded-xl transition-colors",
        selected && "ring-primary/40 ring-2",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-label={t("group.previewFile", { name: file.name })}
        className="focus-visible:ring-ring relative h-40 shrink-0 cursor-pointer overflow-hidden focus-visible:ring-2 focus-visible:ring-inset"
      >
        <FileCover file={file} />
      </button>
      <div className="flex flex-1 flex-col px-3.5 py-3">
        <p className="text-muted-foreground mb-1 truncate text-xs" title={file.source}>
          {file.source || t("group.badgeUnknown")}
        </p>
        <button
          type="button"
          onClick={onSelect}
          className="hover:text-primary cursor-pointer text-left text-sm font-medium break-words"
        >
          <span className="line-clamp-2" title={file.name}>
            {file.name}
          </span>
        </button>
        <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs">
          <span>{t(`fileType.${file.fileType}`)}</span>
          <span>{formatBytes(file.size)}</span>
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 pt-2">
          <span className="text-muted-foreground text-xs">{t(`relativeTime.${rel.key}`, { count: rel.count })}</span>
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("group.previewFile", { name: file.name })}
              onClick={onSelect}
            >
              <Eye className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("sheet.downloadFile", { name: file.name })}
              onClick={() =>
                void downloadDeliverable(client, file.id, file.name).catch(() => toast.error(t("sheet.downloadFailed")))
              }
            >
              <Download className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}
