import dayjs from "dayjs";
import { Download, Trash2, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Island } from "@/components/layout/island";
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
    <Island className="animate-in slide-in-from-right-10 flex w-96 shrink-0 flex-col duration-300">
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <h3 className="text-foreground truncate text-sm font-medium">{file.name}</h3>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground h-7 w-7 hover:bg-transparent"
        >
          <X className="size-4" />
        </Button>
      </div>

      <div className="flex min-h-0 grow flex-col overflow-y-auto">
        {/* Preview area */}
        <div className="bg-muted/30 flex h-52 shrink-0 items-center justify-center">
          {file.thumbnailUrl ? (
            <img src={file.thumbnailUrl} alt={file.name} className="size-full object-contain p-4" />
          ) : (
            <config.icon className={cn("size-16", config.className)} />
          )}
        </div>

        {/* Metadata */}
        <div className="space-y-3 p-4">
          <MetaRow label={t("preview.type")} icon={config.icon} iconClass={config.className} value={config.label} />
          <MetaRow label={t("preview.size")} value={formatBytes(file.size)} />
          <MetaRow label={t("preview.modified")} value={dayjs(file.updatedAt).format("DD MMM YYYY")} />
          <MetaRow label={t("preview.mime")} value={file.mimeType} />

          <div className="bg-border my-1 h-px" />

          <MetaRow label={t("preview.task")} value={file.taskName} />
          <MetaRow
            label={t("preview.category")}
            value={file.category === "input" ? t("preview.input") : t("preview.output")}
          />
        </div>
      </div>

      {/* Actions footer */}
      <div className="flex shrink-0 items-center gap-2 border-t px-4 py-3">
        <Button variant="outline" size="sm" className="flex-1">
          <Download className="size-4" />
          {t("preview.download")}
        </Button>
        <Button variant="ghost" size="icon-sm" className="hover:bg-destructive/10 hover:text-destructive">
          <Trash2 className="size-4" />
        </Button>
      </div>
    </Island>
  );
}

function MetaRow({
  label,
  value,
  icon: IconComp,
  iconClass,
}: {
  label: string;
  value: string;
  icon?: LucideIcon;
  iconClass?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div className="flex items-center gap-1.5">
        {IconComp && <IconComp className={cn("size-3.5", iconClass)} />}
        <span className="text-right text-xs font-medium">{value}</span>
      </div>
    </div>
  );
}
