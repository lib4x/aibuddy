import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { FILE_TYPE_CONFIG, formatBytes, relativeTimeKey, type StorageFile } from "./data";

interface FileListProps {
  now: number;
  files: StorageFile[];
  selectedFileId: string | null;
  onSelectFile: (file: StorageFile) => void;
}

export function FileList({ files, selectedFileId, onSelectFile, now }: FileListProps) {
  const { t } = useTranslation("deliverables");

  if (files.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("page.noFilesFound")}</p>
      </div>
    );
  }

  return (
    <div>
      {/* Column labels */}
      <div className="text-muted-foreground border-border/60 flex items-center gap-3 border-b px-3 pb-2 text-xs font-medium">
        <span className="min-w-0 flex-1">{t("fileList.name")}</span>
        <span className="hidden w-20 shrink-0 text-right sm:block">{t("fileList.size")}</span>
        <span className="w-24 shrink-0 text-right">{t("fileList.modified")}</span>
        <span className="hidden w-40 shrink-0 text-right md:block">{t("fileList.source")}</span>
      </div>

      {/* Rows */}
      <div className="space-y-0.5">
        {files.map((file) => {
          const config = FILE_TYPE_CONFIG[file.fileType];
          const isSelected = selectedFileId === file.id;
          const relative = relativeTimeKey(file.updatedAt, now);

          return (
            <button
              key={file.id}
              type="button"
              aria-label={t("group.previewFile", { name: file.name })}
              onClick={() => onSelectFile(file)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-3 rounded-md px-3 py-3 text-left transition-colors",
                isSelected ? "bg-primary/10" : "hover:bg-accent/50",
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <config.icon className={cn("size-4 shrink-0", config.className)} />
                <span className="truncate text-sm" title={file.name}>
                  {file.name}
                </span>
              </div>
              <span className="text-muted-foreground hidden w-20 shrink-0 text-right text-xs sm:block">
                {formatBytes(file.size)}
              </span>
              <span className="text-muted-foreground w-24 shrink-0 text-right text-xs">
                {t(`relativeTime.${relative.key}`, { count: relative.count })}
              </span>
              <span
                className="text-muted-foreground hidden w-40 shrink-0 truncate text-right text-xs md:block"
                title={file.source}
              >
                {file.source || t("group.badgeUnknown")}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
