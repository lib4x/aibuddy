import { CheckCircle2, ClipboardCheck, Download, ExternalLink, Eye, FileQuestion, UsersRound } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import type { DeliveryArtifactListItem, DeliveryHostKind } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useDeliverablesClient } from "@/context/service-context";
import { downloadDeliverable } from "@/tools/components/artifact-preview";
import { artifactBasename } from "@/tools/components/artifact-utils";

import { detectFileType, FILE_TYPE_CONFIG, firstSentence, formatBytes, groupByTask, relativeTimeKey } from "./data";
import type { DeliveryTaskGroup } from "./data";

interface TaskGroupViewProps {
  items: DeliveryArtifactListItem[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}

/**
 * 按来源分组的交付视图(/deliverables 默认视图)。每张卡 = 一个宿主(任务 / 对话)的交付:
 * 来源图标 + 标题(带来源徽章)+ 最新交付摘要 + 度量,下面是文件行(类型瓦片 + 悬停下载,
 * 单击整行打开全框预览)。宿主标题按「真实名 → 摘要首句 → 日期」降级 —— 永不显示裸「未命名」。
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
    <div className="flex flex-col gap-3.5">
      {groups.map((group, index) => (
        <TaskGroupCard
          key={group.hostId}
          group={group}
          now={now}
          selectedId={selectedId}
          featured={index === 0}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

// -- host presentation -------------------------------------------------------

const HOST_ICON: Record<"task" | "chat" | "unknown", LucideIcon> = {
  task: ClipboardCheck,
  chat: UsersRound,
  unknown: FileQuestion,
};

/** Link target for a resolved host — null when the host is unknown (no navigable page). */
function hostPath(kind: DeliveryHostKind | null, hostId: string): string | null {
  if (kind === "task") return `/tasks/${hostId}`;
  if (kind === "chat") return `/teams/${hostId}`;
  return null;
}

function TaskGroupCard({
  group,
  now,
  selectedId,
  onOpen,
  featured,
}: {
  group: DeliveryTaskGroup;
  now: number;
  selectedId: string | null;
  featured: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("deliverables");
  const rel = relativeTimeKey(group.latestAt, now);
  const kind = group.hostKind;
  const HostIcon = HOST_ICON[kind ?? "unknown"];
  const path = hostPath(kind, group.hostId);

  // Card title, never a bare "untitled": real host name → first sentence of the latest summary →
  // a dated "{when} · N files" label. `derived` renders the two fallbacks muted.
  const fallbackClause = group.hostTitle ? "" : group.summary ? firstSentence(group.summary) : "";
  const title = group.hostTitle
    ? { text: group.hostTitle, derived: false }
    : fallbackClause
      ? { text: fallbackClause, derived: true }
      : {
          text: t("group.datedFallback", {
            when: t(`relativeTime.${rel.key}`, { count: rel.count }),
            count: group.files.length,
          }),
          derived: true,
        };
  const badge =
    kind === "task"
      ? { label: t("group.badgeTask"), cls: "text-foreground/70" }
      : kind === "chat"
        ? { label: t("group.badgeChat"), cls: "text-foreground/70" }
        : { label: t("group.badgeUnknown"), cls: "text-muted-foreground/70" };
  const primaryFile = group.files[0];

  return (
    <div
      className={cn(
        "border-border/60 bg-card hover:border-border overflow-hidden rounded-lg border transition-colors",
        featured && "border-primary/30 bg-primary/[0.025]",
      )}
    >
      <div className="flex flex-col gap-3 px-4 pt-4 pb-3.5 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 gap-3">
          <div
            className={cn(
              "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md",
              kind ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground border-border/60 border",
            )}
          >
            <HostIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {path ? (
                <Link
                  to={path}
                  className={cn(
                    "block truncate text-sm font-semibold tracking-tight transition-colors hover:underline",
                    title.derived ? "text-muted-foreground font-medium" : "text-foreground hover:text-primary",
                  )}
                >
                  {title.text}
                </Link>
              ) : (
                <span
                  className={cn(
                    "block truncate text-sm tracking-tight",
                    title.derived ? "text-muted-foreground font-medium" : "text-foreground font-semibold",
                  )}
                >
                  {title.text}
                </span>
              )}
              <span
                className={cn(
                  "border-border/70 bg-background text-2xs shrink-0 rounded border px-1.5 py-px font-mono tracking-wide uppercase",
                  badge.cls,
                )}
              >
                {badge.label}
              </span>
            </div>
            {group.summary && <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{group.summary}</p>}
            <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="text-success size-3.5" />
                {t("group.completed")}
              </span>
              <span>{t("group.meta", { count: group.files.length, size: formatBytes(group.totalSize) })}</span>
              <span>{t(`relativeTime.${rel.key}`, { count: rel.count })}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 pl-12 lg:pl-0">
          {path && (
            <Button asChild variant="outline" size="sm" className="hidden sm:inline-flex">
              <Link to={path}>
                <ExternalLink className="size-3.5" />
                {t("group.openSource")}
              </Link>
            </Button>
          )}
          {primaryFile && (
            <Button size="sm" onClick={() => onOpen(primaryFile.id)}>
              <Eye className="size-3.5" />
              {t("group.previewResult")}
            </Button>
          )}
        </div>
      </div>

      <div className="border-border/60 bg-background/35 border-t px-4 py-3">
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {group.files.map((file) => (
            <FileCard key={file.id} file={file} selected={selectedId === file.id} onOpen={onOpen} />
          ))}
        </div>
      </div>
    </div>
  );
}

function FileCard({
  file,
  selected,
  onOpen,
}: {
  file: DeliveryArtifactListItem;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("deliverables");
  const client = useDeliverablesClient();
  const name = artifactBasename(file.path);
  const fileType = detectFileType(name);
  const cfg = FILE_TYPE_CONFIG[fileType];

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
        "group border-border/70 bg-card hover:bg-accent/50 flex min-h-14 cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors",
        selected && "border-primary bg-primary/5",
      )}
    >
      <div className="border-border/60 bg-muted/45 flex size-9 shrink-0 items-center justify-center rounded-md border">
        <cfg.icon className={cn("size-4.5", cfg.className)} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-xs font-medium">{name}</div>
        <div className="text-muted-foreground text-2xs mt-1 flex items-center gap-2">
          <span>{t(`fileType.${fileType}`)}</span>
          <span className="bg-border size-1 rounded-full" />
          <span className="font-mono tabular-nums">{formatBytes(file.size)}</span>
        </div>
      </div>
      <button
        type="button"
        aria-label={t("sheet.download")}
        title={t("sheet.download")}
        onClick={(e) => {
          e.stopPropagation();
          void downloadDeliverable(client, file.id, name).catch(() => toast.error(t("sheet.downloadFailed")));
        }}
        className="text-muted-foreground hover:bg-secondary hover:text-foreground flex size-7 shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
      >
        <Download className="size-3.5" />
      </button>
    </div>
  );
}
