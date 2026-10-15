import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useAdminForceAbortTask } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

/** Minimal shape both the list row and the detail page can supply. */
export interface ForceAbortTarget {
  id: string;
  title: string | null;
  ownerEmail: string | null;
}

/**
 * Emergency force-abort confirmation — shared by the task list and the task
 * detail page so the copy + reason capture stay identical. Renders nothing when
 * `target` is null.
 */
export function ForceAbortTaskDialog({ target, onClose }: { target: ForceAbortTarget | null; onClose: () => void }) {
  const { t } = useTranslation("admin");
  const force = useAdminForceAbortTask();
  const canAbort = useAdminAction("tasks.abort");
  const [reason, setReason] = useState("");

  if (!target || !canAbort) return null;

  function submit() {
    if (!target) return;
    force.mutate({ id: target.id, reason: reason.trim() || undefined }, { onSuccess: () => onClose() });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("tasks.forceAbort.title")}</DialogTitle>
          <DialogDescription>
            {t("tasks.forceAbort.description", { name: target.title || t("tasks.untitled") })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">
            {t("tasks.forceAbort.owner")}: {target.ownerEmail ?? "—"}
          </p>
          <Textarea
            placeholder={t("tasks.forceAbort.reasonPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={force.isPending}>
            {t("tasks.forceAbort.cancel")}
          </Button>
          <Button variant="destructive" onClick={submit} disabled={force.isPending}>
            {force.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("tasks.forceAbort.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
