import { Download, ListChecks, MessagesSquare, Package } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import type { DeliveryArtifactListItem, DeliveryHostKind } from "@aibuddy/common";

import { cn } from "@/lib/utils";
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
      {groups.map((group) => (
        <TaskGroupCard key={group.hostId} group={group} now={now} selectedId={selectedId} onOpen={onOpen} />
      ))}
    </div>
  );
}

// -- host presentation -------------------------------------------------------

const HOST_ICON: Record<"task" | "chat" | "unknown", LucideIcon> = {
  task: ListChecks,
  chat: MessagesSquare,
  unknown: Package,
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
}: {
  group: DeliveryTaskGroup;
  now: number;
  selectedId: string | null;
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

  return (
    <div className="border-border/60 bg-card hover:border-border overflow-hidden rounded-xl border transition-colors">
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-3">
        <div
          className={cn(
            "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md",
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
        </div>
        <div className="text-muted-foreground shrink-0 text-right text-xs tabular-nums">
          <div className="text-foreground font-medium">
            {t("group.meta", { count: group.files.length, size: formatBytes(group.totalSize) })}
          </div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5">
            <span className="bg-success size-1.5 rounded-full" />
            {t(`relativeTime.${rel.key}`, { count: rel.count })}
          </div>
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

// -- file row ----------------------------------------------------------------

/**
 * Typed tile: a quiet neutral square carrying just the per-type icon. The extension is already
 * shown by the adjacent filename, so the tile stays a calm leading indicator rather than a busy
 * chip — and avoids a sub-floor label font the type scale doesn't allow.
 */
function FileTile({ name }: { name: string }) {
  const cfg = FILE_TYPE_CONFIG[detectFileType(name)];
  return (
    <div className="border-foreground/10 bg-muted/50 flex size-8 shrink-0 items-center justify-center rounded-sm border">
      <cfg.icon className={cn("size-4", cfg.className)} />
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
        selected ? "bg-primary/5" : "hover:bg-accent/50",
      )}
    >
      <FileTile name={name} />
      <span className="min-w-0 flex-1 truncate font-mono text-xs">{name}</span>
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
