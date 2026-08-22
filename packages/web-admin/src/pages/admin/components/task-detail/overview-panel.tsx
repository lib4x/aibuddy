import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowDownToLine, ArrowUpFromLine, Brain, DatabaseZap, MessagesSquare, Sigma } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTaskDetail } from "@aibuddy/web-admin/contracts/admin.contract";

import { formatDuration, formatTokens } from "../task-format";

function Tile({
  icon: Icon,
  value,
  label,
  color,
  bg,
}: {
  icon: LucideIcon;
  value: ReactNode;
  label: string;
  color: string;
  bg: string;
}) {
  return (
    <div className="border-border flex items-center gap-3 rounded-xl border p-4">
      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-md", bg)}>
        <Icon className={cn("size-5", color)} />
      </div>
      <div className="min-w-0">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className="text-foreground text-lg leading-tight font-semibold tabular-nums">{value}</p>
      </div>
    </div>
  );
}

export function OverviewPanel({ task }: { task: AdminTaskDetail }) {
  const { t } = useTranslation("admin");
  const u = task.usage;

  const avgPerStep = task.stepCount > 0 ? Math.round(u.totalTokens / task.stepCount) : 0;
  const cacheHit =
    u.inputTokens > 0 && Number.isFinite(u.cacheReadTokens)
      ? Math.round((u.cacheReadTokens / u.inputTokens) * 100)
      : null;
  const endMs = task.isActive ? Date.now() : task.updatedAt;

  // Cache economics. Anthropic pricing: read 0.1× · write 1.25× vs 1.0× normal input.
  // Net saved (base-input-token equiv) = 0.9·read − 0.25·write; the read/write ratio
  // shows how well each costly write amortized (net-positive break-even ≈ 0.28×).
  const hasCache = u.cacheReadTokens > 0 || u.cacheWriteTokens > 0;
  const rwRatio = u.cacheWriteTokens > 0 ? u.cacheReadTokens / u.cacheWriteTokens : null;
  const cacheSaved = Math.round(0.9 * u.cacheReadTokens - 0.25 * u.cacheWriteTokens);
  const cacheBase = u.cacheReadTokens + u.cacheWriteTokens;
  const cacheSavedPct = cacheBase > 0 ? Math.round((cacheSaved / cacheBase) * 100) : 0;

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
          value={
            // Write / read stacked with prefixes — write first (the cache is created
            // before it can be read back), and the combined "x / y" wraps in the
            // narrow tile; two labeled lines stay legible.
            <span className="flex flex-col gap-0.5 text-sm leading-tight">
              <span>
                <span className="text-muted-foreground mr-1 font-normal">{t("tasks.detail.tiles.cacheWrite")}</span>
                {formatTokens(u.cacheWriteTokens)}
              </span>
              <span>
                <span className="text-muted-foreground mr-1 font-normal">{t("tasks.detail.tiles.cacheRead")}</span>
                {formatTokens(u.cacheReadTokens)}
              </span>
            </span>
          }
          label={t("tasks.detail.tiles.cache")}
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
          cacheHit: cacheHit ?? "—",
        })}
      </p>

      {hasCache && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span>{t("tasks.detail.cache.ratio", { ratio: rwRatio != null ? `${rwRatio.toFixed(1)}×` : "—" })}</span>
          <span>
            {t("tasks.detail.cache.saved")}{" "}
            <span
              className={cn(
                "font-medium tabular-nums",
                cacheSaved >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400",
              )}
            >
              ≈ {formatTokens(cacheSaved)} ({cacheSavedPct}%)
            </span>
          </span>
        </p>
      )}
    </div>
  );
}
