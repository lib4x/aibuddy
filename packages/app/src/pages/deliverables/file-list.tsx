import dayjs from "dayjs";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { FILE_TYPE_CONFIG, formatBytes, type StorageFile } from "./data";

interface FileListProps {
  files: StorageFile[];
  selectedFileId: string | null;
  onSelectFile: (file: StorageFile) => void;
}

export function FileList({ files, selectedFileId, onSelectFile }: FileListProps) {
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
      <div className="text-muted-foreground text-2xs flex items-center gap-3 px-2 pb-2 font-medium tracking-wider uppercase">
        <span className="min-w-0 flex-1">{t("fileList.name")}</span>
        <span className="w-20 shrink-0 text-right">{t("fileList.size")}</span>
        <span className="w-24 shrink-0 text-right">{t("fileList.modified")}</span>
        <span className="w-14 shrink-0 text-right">{t("fileList.source")}</span>
      </div>

      {/* Rows */}
      <div className="space-y-0.5">
        {files.map((file) => {
          const config = FILE_TYPE_CONFIG[file.fileType];
          const isSelected = selectedFileId === file.id;

          return (
            <button
              key={file.id}
              onClick={() => onSelectFile(file)}
              className={cn(
                "flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-colors",
                isSelected ? "bg-primary/10" : "hover:bg-accent/50",
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <config.icon className={cn("size-4 shrink-0", config.className)} />
                <span className="truncate text-sm">{file.name}</span>
              </div>
              <span className="text-muted-foreground w-20 shrink-0 text-right text-xs">{formatBytes(file.size)}</span>
              <span className="text-muted-foreground w-24 shrink-0 text-right text-xs">
                {dayjs(file.updatedAt).format("DD MMM YYYY")}
              </span>
              <span className="text-muted-foreground w-14 shrink-0 text-right text-xs capitalize">{file.category}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
