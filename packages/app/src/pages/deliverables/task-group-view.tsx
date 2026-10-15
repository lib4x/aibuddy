import { useState } from "react";
import { ArrowUpRight, ClipboardCheck, FileQuestion, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";
import { artifactBasename } from "@/tools/components/artifact-utils";

import {
  detectFileType,
  FILE_TYPE_CONFIG,
  firstSentence,
  formatBytes,
  hostPath,
  relativeTimeKey,
  toStorageFile,
} from "./data";
import type { DeliveryTaskGroup } from "./data";
import { FileCover } from "./file-cover";

interface TaskGroupViewProps {
  now: number;
  groups: DeliveryTaskGroup[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}

export function TaskGroupView({ groups, selectedId, onOpen, now }: TaskGroupViewProps) {
  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <TaskGroupCard key={group.hostId} now={now} group={group} selectedId={selectedId} onOpen={onOpen} />
      ))}
    </div>
  );
}

function TaskGroupCard({
  now,
  group,
  selectedId,
  onOpen,
}: {
  now: number;
  group: DeliveryTaskGroup;
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("deliverables");
  const [expanded, setExpanded] = useState(false);
  const rel = relativeTimeKey(group.latestAt, now);
  const path = hostPath(group.hostKind, group.hostId);
  const Icon = group.hostKind === "task" ? ClipboardCheck : group.hostKind === "chat" ? UsersRound : FileQuestion;
  const title =
    group.hostTitle ||
    (group.summary
      ? firstSentence(group.summary)
      : t("group.datedFallback", {
          when: t(`relativeTime.${rel.key}`, { count: rel.count }),
          count: group.files.length,
        }));
  // Prefer a supported visual preview, independently of the user's file sorting.
  const primaryFile =
    [...group.files]
      .sort((a, b) => b.lastDeliveredAt - a.lastDeliveredAt)
      .find((file) => {
        const name = artifactBasename(file.path);
        return detectFileType(name) === "image" || /\.(md|markdown|html|htm)$/i.test(name);
      }) ?? group.files[0];
  const files = expanded ? group.files : group.files.slice(0, 3);

  return (
    <article className="card grid min-w-0 overflow-hidden rounded-xl sm:grid-cols-[160px_minmax(0,1fr)]">
      <button
        type="button"
        aria-label={t("group.previewFile", { name: artifactBasename(primaryFile.path) })}
        onClick={() => onOpen(primaryFile.id)}
        className="focus-visible:ring-ring relative h-36 cursor-pointer overflow-hidden focus-visible:ring-2 focus-visible:ring-inset sm:h-full sm:min-h-40"
      >
        <div className="absolute inset-0">
          <FileCover key={primaryFile.id} file={toStorageFile(primaryFile)} />
        </div>
      </button>
      <div className="flex min-w-0 flex-col px-4 py-3">
        <div className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs">
          <Icon className="size-3.5" />
          <span>
            {t(
              group.hostKind === "task"
                ? "group.badgeTask"
                : group.hostKind === "chat"
                  ? "group.badgeChat"
                  : "group.badgeUnknown",
            )}
          </span>
          {path && (
            <Link to={path} className="hover:text-foreground ml-auto inline-flex items-center gap-1">
              {t("group.openSource")}
              <ArrowUpRight className="size-3" />
            </Link>
          )}
        </div>
        <h2 className="text-sm font-semibold sm:text-base">
          <span className="line-clamp-2" title={title}>
            {title}
          </span>
        </h2>
        {group.summary && group.hostTitle && (
          <p className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed">{group.summary}</p>
        )}
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {files.map((file) => {
            const name = artifactBasename(file.path);
            const config = FILE_TYPE_CONFIG[detectFileType(name)];
            return (
              <button
                key={file.id}
                type="button"
                title={name}
                aria-label={t("group.previewFile", { name })}
                onClick={() => onOpen(file.id)}
                className={cn(
                  "bg-muted/60 hover:bg-accent focus-visible:ring-ring inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors focus-visible:ring-2",
                  selectedId === file.id && "bg-primary/10 text-primary",
                )}
              >
                <config.icon className={cn("size-3.5 shrink-0", config.className)} />
                <span className="max-w-60 truncate">{name}</span>
              </button>
            );
          })}
          {group.files.length > 3 && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              className="text-muted-foreground hover:text-foreground cursor-pointer rounded-md px-2 py-1.5 text-xs"
            >
              {expanded ? t("group.collapse") : t("group.moreFiles", { count: group.files.length - 3 })}
            </button>
          )}
        </div>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-2">
          <span className="text-muted-foreground text-xs">
            {t(`relativeTime.${rel.key}`, { count: rel.count })}
            <span className="mx-2">·</span>
            {t("group.meta", { count: group.files.length, size: formatBytes(group.totalSize) })}
          </span>
          <button
            type="button"
            onClick={() => onOpen(primaryFile.id)}
            className="text-primary hover:text-primary/80 inline-flex cursor-pointer items-center gap-1 rounded-md py-1 text-xs font-medium"
          >
            {t("group.previewResult")}
            <ArrowUpRight className="size-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}
