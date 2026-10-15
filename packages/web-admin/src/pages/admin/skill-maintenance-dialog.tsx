import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import {
  useAdminRefreshSystemSkillCache,
  useAdminSkillSyncStatus,
  useAlignSkillSync,
} from "@aibuddy/web-admin/hooks/use-admin";

export function SkillMaintenanceDialog({ mode, onClose }: { mode: "sync" | "refresh"; onClose: () => void }) {
  const { t } = useTranslation("admin");
  const sync = useAdminSkillSyncStatus(mode === "sync");
  const align = useAlignSkillSync();
  const refresh = useAdminRefreshSystemSkillCache();
  const mutation = mode === "sync" ? align : refresh;
  const status = sync.data;
  const rows = status
    ? [
        ...status.unmirrored.map((name) => ({ name, action: "descImport" })),
        ...status.mismatched.map((name) => ({ name, action: "descUpdate" })),
        ...status.orphans.map((name) => ({ name, action: "descRemove" })),
      ]
    : [];
  const error = mutation.error || (mode === "sync" ? sync.error : null);
  const execute = () =>
    mutation.mutate(undefined, {
      onSuccess: () => {
        toast.success(t(mode === "sync" ? "skills.maintenance.synced" : "skills.maintenance.refreshed"));
        if (mode === "refresh") onClose();
      },
    });

  return (
    <Dialog open onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent
        showCloseButton={!mutation.isPending}
        className={`flex max-h-[85vh] flex-col ${mode === "sync" ? "sm:max-w-xl" : "sm:max-w-md"} [&_button]:rounded-sm`}
      >
        <DialogHeader>
          <DialogTitle>{t(mode === "sync" ? "skills.sync.title" : "skills.refresh.action")}</DialogTitle>
          <DialogDescription>
            {t(mode === "sync" ? "skills.maintenance.syncDescription" : "skills.maintenance.refreshDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto" aria-busy={mutation.isPending || (mode === "sync" && sync.isFetching)}>
          {mode !== "sync" ? null : sync.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : status ? (
            <div className="space-y-4">
              <div className="bg-muted/40 rounded-md p-4">
                <p className="text-sm font-medium" role="status">
                  {rows.length ? t("skills.sync.driftTitle", { count: rows.length }) : t("skills.sync.inSyncTitle")}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t("skills.sync.sources", {
                    storage: status.synced + status.unmirrored.length + status.mismatched.length,
                    db: status.synced + status.orphans.length + status.mismatched.length,
                  })}
                </p>
              </div>
              {rows.length > 0 && (
                <div>
                  <p className="mb-2 text-sm font-medium">{t("skills.sync.changesTitle")}</p>
                  <ul className="space-y-2">
                    {rows.map((row) => (
                      <li key={row.action + row.name} className="bg-muted/30 rounded-sm px-3 py-2">
                        <p className="text-sm break-all">{row.name}</p>
                        <p className="text-muted-foreground mt-1 text-xs">{t(`skills.sync.${row.action}`)}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
          {error && (
            <p role="alert" className="text-destructive bg-destructive/10 mt-3 rounded-sm p-3 text-sm">
              {error instanceof Error ? error.message : t("skills.maintenance.failed")}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={mutation.isPending} onClick={onClose}>
            {t(mode === "refresh" ? "skills.import.cancel" : "skills.preview.close")}
          </Button>
          {mode === "sync" && (
            <SaveButton
              variant="outline"
              size="sm"
              pending={sync.isFetching}
              disabled={align.isPending}
              className="bg-background text-foreground hover:bg-muted"
              icon={RefreshCw}
              label={t("skills.sync.recheck")}
              onClick={() => void sync.refetch()}
            />
          )}
          {(mode === "refresh" || rows.length > 0) && (
            <SaveButton
              size="sm"
              pending={mutation.isPending}
              disabled={mode === "sync" && (sync.isFetching || !!sync.error || !status)}
              label={t(mode === "sync" ? "skills.sync.alignAll" : "skills.maintenance.confirmRefresh")}
              savingLabel={t(mode === "sync" ? "skills.sync.aligning" : "skills.maintenance.refreshing")}
              onClick={execute}
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
