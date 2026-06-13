import type { LucideIcon } from "lucide-react";
import { ArrowDownToLine, ArrowUpFromLine, Brain, DatabaseZap, MessagesSquare, Sigma } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import type { AdminTaskDetail } from "@/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

function Tile({
  icon: Icon,
  value,
  label,
  color,
  bg,
}: {
  icon: LucideIcon;
  value: string;
  label: string;
  color: string;
  bg: string;
}) {
  return (
    <div className="border-border flex items-center gap-3 rounded-xl border p-4">
      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", bg)}>
        <Icon className={cn("size-5", color)} />
      </div>
      <div className="min-w-0">
        <p className="text-foreground text-lg leading-tight font-semibold tabular-nums">{value}</p>
        <p className="text-muted-foreground text-xs">{label}</p>
      </div>
    </div>
  );
}

export function OverviewPanel({ task }: { task: AdminTaskDetail }) {
  const { t } = useTranslation("admin");
  const u = task.usage;

  const avgPerStep = task.stepCount > 0 ? Math.round(u.totalTokens / task.stepCount) : 0;
  const cacheHit = u.inputTokens > 0 ? Math.round((u.cachedInputTokens / u.inputTokens) * 100) : 0;
  const endMs = task.isActive ? Date.now() : task.updatedAt;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Tile
          icon={Sigma}
          value={formatTokens(u.totalTokens)}
          label={t("tasks.detail.tiles.total")}
          color="text-blue-500"
          bg="bg-blue-500/10"
        />
        <Tile
          icon={ArrowDownToLine}
          value={formatTokens(u.inputTokens)}
          label={t("tasks.detail.tiles.input")}
          color="text-sky-500"
          bg="bg-sky-500/10"
        />
        <Tile
          icon={ArrowUpFromLine}
          value={formatTokens(u.outputTokens)}
          label={t("tasks.detail.tiles.output")}
          color="text-emerald-500"
          bg="bg-emerald-500/10"
        />
        <Tile
          icon={DatabaseZap}
          value={formatTokens(u.cachedInputTokens)}
          label={t("tasks.detail.tiles.cached")}
          color="text-amber-500"
          bg="bg-amber-500/10"
        />
        <Tile
          icon={Brain}
          value={formatTokens(u.reasoningTokens)}
          label={t("tasks.detail.tiles.reasoning")}
          color="text-violet-500"
          bg="bg-violet-500/10"
        />
        <Tile
          icon={MessagesSquare}
          value={String(task.messageCount)}
          label={t("tasks.detail.tiles.messages")}
          color="text-muted-foreground"
          bg="bg-muted"
        />
      </div>

      <p className="text-muted-foreground text-xs">
        {t("tasks.detail.derived", {
          duration: formatDuration(task.createdAt, endMs),
          steps: task.stepCount,
          avg: formatTokens(avgPerStep),
          cacheHit,
        })}
      </p>
    </div>
  );
}
