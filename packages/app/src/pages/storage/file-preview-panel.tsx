import { Icon } from "@iconify/react";
import dayjs from "dayjs";
import { Download, ExternalLink, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { FILE_TYPE_CONFIG, formatBytes, StorageFile } from "./data";

interface FilePreviewPanelProps {
  file: StorageFile;
  onClose: () => void;
}

export function FilePreviewPanel({ file, onClose }: FilePreviewPanelProps) {
  const { t } = useTranslation("storage");
  const config = FILE_TYPE_CONFIG[file.fileType];

  return (
    <div className="animate-in slide-in-from-right-10 flex w-96 shrink-0 flex-col py-2 pr-2 pl-1 duration-300">
      <div className="bg-background flex h-full flex-col overflow-hidden rounded-lg shadow-sm">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <h3 className="text-foreground truncate text-sm leading-none font-medium">{t("preview.fileInfo")}</h3>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="hover:text-foreground h-7 w-7 hover:bg-transparent"
          >
            <Icon icon="mdi:close-circle-outline" className="size-4" />
          </Button>
        </div>

        {/* Scrollable content */}
        <div className="flex min-h-0 grow flex-col overflow-y-auto">
          {/* Preview area */}
          <div className="px-4">
            <div className="bg-muted/40 flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg">
              {file.thumbnailUrl ? (
                <img src={file.thumbnailUrl} alt={file.name} className="size-full object-cover" />
              ) : (
                <config.icon className={cn("size-12 opacity-40", config.className)} />
              )}
            </div>
          </div>

          {/* File identity */}
          <div className="mt-4 px-4">
            <p className="text-foreground truncate text-sm font-medium">{file.name}</p>
            <div className="mt-1.5 flex items-center gap-2">
              <Badge variant="secondary" className="h-5 gap-1 px-1.5 text-[10px]">
                <config.icon className={cn("size-3", config.className)} />
                {config.label}
              </Badge>
              <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                {file.category === "input" ? t("preview.input") : t("preview.output")}
              </Badge>
              <span className="text-muted-foreground text-[11px]">{formatBytes(file.size)}</span>
            </div>
          </div>

          {/* Metadata section */}
          <div className="mt-4 px-4">
            <p className="text-muted-foreground mb-2 text-[10px] font-medium tracking-wider uppercase">
              {t("preview.details")}
            </p>
            <div className="bg-muted/30 divide-border/60 flex flex-col divide-y rounded-lg">
              <MetaRow label={t("preview.mime")} value={file.mimeType} />
              <MetaRow label={t("preview.modified")} value={dayjs(file.updatedAt).format("DD MMM YYYY")} />
            </div>
          </div>

          {/* Source section */}
          <div className="mt-4 px-4 pb-4">
            <p className="text-muted-foreground mb-2 text-[10px] font-medium tracking-wider uppercase">
              {t("preview.source")}
            </p>
            <div className="bg-muted/30 divide-border/60 flex flex-col divide-y rounded-lg">
              <MetaRow label={t("preview.task")} value={file.taskName} />
            </div>
          </div>
        </div>

        {/* Actions footer */}
        <div className="flex shrink-0 items-center gap-2 px-4 py-3">
          <Button variant="outline" size="sm" className="flex-1 gap-1.5">
            <Download className="size-3.5" />
            {t("preview.download")}
          </Button>
          <Button variant="outline" size="icon-sm">
            <ExternalLink className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="hover:bg-destructive/10 hover:text-destructive">
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-3 py-2">
      <span className="text-muted-foreground shrink-0 text-xs">{label}</span>
      <span className="text-foreground truncate text-right text-xs">{value}</span>
    </div>
  );
}
