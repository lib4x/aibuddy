import { Download, PackageCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import type { DeliveryArtifactListItem } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { useDeliverablesClient } from "@/context/service-context";
import { downloadDeliverable } from "@/tools/components/artifact-preview";
import { artifactBasename } from "@/tools/components/artifact-utils";

import { detectFileType, FILE_TYPE_CONFIG, formatBytes, groupByTask, relativeTimeKey } from "./data";
import type { DeliveryTaskGroup } from "./data";

interface TaskGroupViewProps {
  items: DeliveryArtifactListItem[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}

/**
 * 按任务分组的交付视图(/deliverables 默认视图)。每张卡 = 一个任务的交付:标题 + 最新交付说明
 * + 度量,下面是文件行(悬停行尾快速下载,单击整行打开全框预览)。
 */
export function TaskGroupView({ items, selectedId, onOpen }: TaskGroupViewProps) {
  const { t } = useTranslation("deliverables");
  const now = Date.now();
  const groups = groupByTask(items);

  if (groups.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("page.noFilesFound")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <TaskGroupCard key={group.hostId} group={group} now={now} selectedId={selectedId} onOpen={onOpen} />
      ))}
    </div>
  );
}

function TaskGroupCard({
  group,
  now,
  selectedId,
  onOpen,
}: {
  group: DeliveryTaskGroup;
  now: number;
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("deliverables");
  const rel = relativeTimeKey(group.latestAt, now);

  return (
    <div className="border-border/60 bg-card overflow-hidden rounded-xl border">
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <div className="bg-primary/10 text-foreground mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg">
          <PackageCheck className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          {group.hostTitle ? (
            <Link
              to={`/tasks/${group.hostId}`}
              className="hover:text-primary block truncate text-sm font-semibold tracking-tight transition-colors"
            >
              {group.hostTitle}
            </Link>
          ) : (
            <span className="text-muted-foreground block truncate text-sm font-semibold tracking-tight">
              {t("group.untitledHost")}
            </span>
          )}
          {group.summary && <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{group.summary}</p>}
        </div>
        <div className="text-muted-foreground shrink-0 text-right text-xs tabular-nums">
          <div className="text-foreground font-medium">
            {t("group.meta", { count: group.files.length, size: formatBytes(group.totalSize) })}
          </div>
          <div className="mt-0.5">{t(`relativeTime.${rel.key}`, { count: rel.count })}</div>
        </div>
      </div>

      <div className="border-border/60 border-t">
        {group.files.map((file) => (
          <FileRow key={file.id} file={file} now={now} selected={selectedId === file.id} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function FileRow({
  file,
  now,
  selected,
  onOpen,
}: {
  file: DeliveryArtifactListItem;
  now: number;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("deliverables");
  const client = useDeliverablesClient();
  const name = artifactBasename(file.path);
  const cfg = FILE_TYPE_CONFIG[detectFileType(name)];
  const rel = relativeTimeKey(file.lastDeliveredAt, now);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(file.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(file.id);
        }
      }}
      className={cn(
        "group/row border-border/40 flex cursor-pointer items-center gap-3 border-t px-4 py-2 transition-colors first:border-t-0",
        selected ? "bg-primary/5" : "hover:bg-muted",
      )}
    >
      <cfg.icon className={cn("size-4 shrink-0", cfg.className)} />
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      <span className="text-muted-foreground w-16 shrink-0 text-right text-xs tabular-nums">
        {formatBytes(file.size)}
      </span>
      <span className="text-muted-foreground w-14 shrink-0 text-right text-xs tabular-nums">
        {t(`relativeTime.${rel.key}`, { count: rel.count })}
      </span>
      <button
        type="button"
        aria-label={t("sheet.download")}
        title={t("sheet.download")}
        onClick={(e) => {
          e.stopPropagation();
          void downloadDeliverable(client, file.id, name).catch(() => toast.error(t("sheet.downloadFailed")));
        }}
        className="text-muted-foreground hover:bg-secondary hover:text-foreground flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100"
      >
        <Download className="size-3.5" />
      </button>
    </div>
  );
}
