import { useMemo } from "react";
import { Image } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { FILE_TYPE_CONFIG, FileType, formatBytes, StorageFile } from "./data";

interface FileGridProps {
  files: StorageFile[];
  selectedFileId: string | null;
  onSelectFile: (file: StorageFile) => void;
}

// Group display order
const TYPE_ORDER: FileType[] = ["image", "video", "code", "document", "archive", "other"];

export function FileGrid({ files, selectedFileId, onSelectFile }: FileGridProps) {
  const { t } = useTranslation("deliverables");
  const groups = useMemo(() => {
    const map = new Map<FileType, StorageFile[]>();
    for (const f of files) {
      const list = map.get(f.fileType) ?? [];
      list.push(f);
      map.set(f.fileType, list);
    }
    return TYPE_ORDER.filter((t) => map.has(t)).map((t) => ({
      type: t,
      config: FILE_TYPE_CONFIG[t],
      files: map.get(t)!,
    }));
  }, [files]);

  if (files.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("page.noFilesFound")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <div key={group.type}>
          {/* Section header */}
          <div className="mb-2 flex items-center gap-2">
            <group.config.icon className={cn("size-4", group.config.className)} />
            <span className="text-xs font-medium tracking-wide uppercase">{group.config.label}s</span>
            <span className="text-muted-foreground text-xs">({group.files.length})</span>
          </div>

          {/* Images: thumbnail grid */}
          {group.type === "image" ? (
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8">
              {group.files.map((file) => (
                <button
                  key={file.id}
                  onClick={() => onSelectFile(file)}
                  className={cn(
                    "group relative aspect-square overflow-hidden rounded-md border-2 transition-colors",
                    selectedFileId === file.id ? "border-primary" : "hover:border-primary/30 border-transparent",
                  )}
                >
                  {file.thumbnailUrl ? (
                    <img src={file.thumbnailUrl} alt={file.name} className="size-full object-cover" />
                  ) : (
                    <div className="bg-muted flex size-full items-center justify-center">
                      <Image className="text-muted-foreground size-6" />
                    </div>
                  )}
                  {/* Hover overlay with name */}
                  <div className="absolute inset-x-0 bottom-0 bg-black/60 px-1.5 py-1 opacity-0 transition-opacity group-hover:opacity-100">
                    <p className="text-2xs truncate text-white">{file.name}</p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            /* Other types: compact list */
            <div className="space-y-0.5">
              {group.files.map((file) => (
                <button
                  key={file.id}
                  onClick={() => onSelectFile(file)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors",
                    selectedFileId === file.id ? "bg-primary/10" : "hover:bg-muted",
                  )}
                >
                  <group.config.icon className={cn("size-4 shrink-0", group.config.className)} />
                  <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
                  <span className="text-muted-foreground shrink-0 text-xs">{formatBytes(file.size)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
