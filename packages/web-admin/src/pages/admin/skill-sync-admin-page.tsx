import { AlertTriangle, ArrowDownToLine, Check, Loader2, RefreshCw, Trash2, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { SkillSyncStatus } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DetailSkeleton } from "@aibuddy/app/components/skill-viewer";
import { Button } from "@aibuddy/app/components/ui/button";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminSkillSyncStatus, useAlignSkillSync } from "@aibuddy/web-admin/hooks/use-admin";

import { driftCount } from "./skill-admin-shared";

/**
 * Admin skill sync — a dedicated route (`/admin/skills/sync`). Reconciliation is
 * a health readout, so this stays a centered status card (a full-bleed layout for
 * a mostly-"all good" confirmation would be a big empty page), with a calm list
 * of the changes an align would apply when there IS drift.
 */
export function SkillSyncAdminPage() {
  const { t } = useTranslation("admin");
  const navigate = useNavigate();
  const { data: status, isLoading, refetch, isFetching } = useAdminSkillSyncStatus();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("skills.title", "System skills"), onClick: () => navigate("/admin/skills") },
              { label: t("skills.sync.title", "Sync") },
            ]}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading || !status ? (
          <div className="p-6">
            <DetailSkeleton />
          </div>
        ) : (
          <SyncBody status={status} onRecheck={() => void refetch()} rechecking={isFetching} />
        )}
      </div>
    </div>
  );
}

type SyncOp = "import" | "update" | "remove";

const OP: Record<
  SyncOp,
  { icon: LucideIcon; tint: string; descKey: string; descFallback: string; flowKey: string; flowFallback: string }
> = {
  import: {
    icon: ArrowDownToLine,
    tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    descKey: "skills.sync.descImport",
    descFallback: "Import to the database mirror",
    flowKey: "skills.sync.flowIn",
    flowFallback: "Storage → Database",
  },
  update: {
    icon: RefreshCw,
    tint: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    descKey: "skills.sync.descUpdate",
    descFallback: "Refresh cached metadata",
    flowKey: "skills.sync.flowIn",
    flowFallback: "Storage → Database",
  },
  remove: {
    icon: Trash2,
    tint: "bg-red-500/10 text-red-600 dark:text-red-400",
    descKey: "skills.sync.descRemove",
    descFallback: "Remove from database — no longer in storage",
    flowKey: "skills.sync.flowDbOnly",
    flowFallback: "Database only",
  },
};

/**
 * Sync panel — treats reconciliation as a system-health view: a status card as
 * the hero, then a calm single-column list of the changes an align would apply.
 */
function SyncBody({
  status,
  onRecheck,
  rechecking,
}: {
  status: SkillSyncStatus;
  onRecheck: () => void;
  rechecking: boolean;
}) {
  const { t } = useTranslation("admin");
  const align = useAlignSkillSync();
  const count = driftCount(status);
  const ok = count === 0;
  const storageCount = status.synced + status.unmirrored.length + status.mismatched.length;
  const dbCount = status.synced + status.orphans.length + status.mismatched.length;

  const rows: Array<{ name: string; op: SyncOp }> = [
    ...status.unmirrored.map((name) => ({ name, op: "import" as const })),
    ...status.mismatched.map((name) => ({ name, op: "update" as const })),
    ...status.orphans.map((name) => ({ name, op: "remove" as const })),
  ];

  return (
    <div className={cn("mx-auto flex min-h-full max-w-md flex-col gap-4 p-6", ok && "justify-center")}>
      <div className="card rounded-xl px-6 py-8 text-center">
        <div
          className={cn(
            "mx-auto grid size-12 place-items-center rounded-full",
            ok ? "bg-emerald-500/10 text-emerald-500" : "bg-amber-500/10 text-amber-500",
          )}
        >
          {ok ? <Check className="size-6" /> : <AlertTriangle className="size-5" />}
        </div>

        <h2 className="mt-4 text-base font-semibold">
          {ok ? t("skills.sync.inSyncTitle", "In sync") : t("skills.sync.driftTitle", { count })}
        </h2>
        <p className="text-muted-foreground mx-auto mt-1 max-w-xs text-sm">
          {ok
            ? t("skills.sync.inSync", "The database mirror is fully in sync with storage")
            : t(
                "skills.sync.summary",
                "The database mirror has drifted from storage — storage is the source of truth.",
              )}
        </p>

        <p className="text-muted-foreground mt-3 text-xs tabular-nums">
          {t("skills.sync.sources", { storage: storageCount, db: dbCount })}
          {!ok && status.synced > 0 && <> · {t("skills.sync.syncedCount", { count: status.synced })}</>}
        </p>

        <div className="mt-5 flex justify-center">
          {ok ? (
            <Button variant="outline" size="sm" onClick={onRecheck} disabled={rechecking}>
              {rechecking && <Loader2 className="size-3.5 animate-spin" />}
              {t("skills.sync.recheck", "Re-check")}
            </Button>
          ) : (
            <Button size="sm" onClick={() => align.mutate()} disabled={align.isPending}>
              {align.isPending && <Loader2 className="size-3.5 animate-spin" />}
              {align.isPending ? t("skills.sync.aligning", "Aligning…") : t("skills.sync.alignAll", "Align all")}
            </Button>
          )}
        </div>
      </div>

      {!ok && (
        <div className="card overflow-hidden rounded-xl">
          <div className="flex items-center justify-between border-b px-4 py-2.5">
            <span className="text-muted-foreground text-2xs font-semibold tracking-wider uppercase">
              {t("skills.sync.changesTitle", "Pending changes")}
            </span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {t("skills.sync.changesN", { count: rows.length })}
            </span>
          </div>
          {rows.map((r) => (
            <SyncRow key={`${r.op}:${r.name}`} name={r.name} op={r.op} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One pending change: soft-tinted op icon + skill name + plain-language action. */
function SyncRow({ name, op }: { name: string; op: SyncOp }) {
  const { t } = useTranslation("admin");
  const meta = OP[op];
  const Icon = meta.icon;
  return (
    <div className="hover:bg-muted/30 flex items-center gap-3 border-b px-4 py-3 transition-colors last:border-b-0">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", meta.tint)}>
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="text-muted-foreground text-xs">{t(meta.descKey, meta.descFallback)}</div>
      </div>
      <span className="text-muted-foreground/80 text-2xs font-semibold tracking-wider whitespace-nowrap uppercase">
        {t(meta.flowKey, meta.flowFallback)}
      </span>
    </div>
  );
}
