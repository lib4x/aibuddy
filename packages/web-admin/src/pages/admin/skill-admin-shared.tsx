import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillSyncStatus } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { useAdminDeleteSystemSkill } from "@aibuddy/web-admin/hooks/use-admin";

/** Total DB↔storage drift — orphans + unmirrored + mismatched. */
export function driftCount(status: SkillSyncStatus): number {
  return status.orphans.length + status.unmirrored.length + status.mismatched.length;
}

/**
 * Delete-confirmation dialog for a system skill — shared by the console (row
 * quick-action) and the detail page. `name` null ⇒ closed; `onDeleted` fires
 * with the removed name so the caller can navigate away.
 */
export function SkillDeleteDialog({
  name,
  onOpenChange,
  onDeleted,
}: {
  name: string | null;
  onOpenChange: (open: boolean) => void;
  onDeleted: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const remove = useAdminDeleteSystemSkill();

  const onConfirm = () => {
    if (!name) return;
    remove.mutate(name, { onSuccess: () => onDeleted(name) });
  };

  const errorMessage = remove.error instanceof Error ? remove.error.message : null;

  return (
    <Dialog
      open={Boolean(name)}
      onOpenChange={(next) => {
        if (!next) remove.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("skills.delete.title", "Delete system skill")}</DialogTitle>
          <DialogDescription>
            {t(
              "skills.delete.description",
              'This will permanently remove "{{name}}" from the system library for all users. This cannot be undone.',
              { name },
            )}
          </DialogDescription>
        </DialogHeader>
        {errorMessage && (
          <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={remove.isPending}>
            {t("skills.delete.cancel", "Cancel")}
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {remove.isPending ? t("skills.delete.deleting", "Deleting…") : t("skills.delete.confirm", "Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
