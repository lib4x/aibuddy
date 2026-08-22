import { useCallback, useState } from "react";
import { Icon } from "@iconify/react";
import type { Row } from "@tanstack/react-table";
import { SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  ModelFormDialog,
  type LookupModelResult,
  type ModelFormValues,
} from "@aibuddy/app/components/model/model-form-dialog";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { useAdminDeleteModel, useAdminLookupModel, useAdminUpdateModel } from "@aibuddy/web-admin/hooks/use-admin";

import type { AdminModel } from "./model-types";

export function RowActions({ row }: { row: Row<AdminModel> }) {
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteModel = useAdminDeleteModel();
  const { t } = useTranslation("admin");
  const model = row.original;

  const handleDelete = () => {
    deleteModel.mutate(model.id, { onSuccess: () => setConfirmDelete(false) });
  };

  return (
    <div className="flex items-center justify-end gap-1">
      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => setEditOpen(true)}>
        <SquarePen className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-destructive hover:text-destructive"
        onClick={() => setConfirmDelete(true)}
      >
        <Trash2 className="size-4" />
      </Button>

      <EditModelDialog model={model} open={editOpen} onOpenChange={setEditOpen} />

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("models.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("models.deleteDescription", { name: model.name, slug: model.slug })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("models.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteModel.isPending}>
              {deleteModel.isPending && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
              {t("models.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EditModelDialog({
  model,
  open,
  onOpenChange,
}: {
  model: AdminModel;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useTranslation("admin");
  const updateModel = useAdminUpdateModel();
  const lookupModel = useAdminLookupModel();

  const handleLookup = useCallback(
    async (modelId: string): Promise<LookupModelResult> => {
      return new Promise((resolve, reject) => {
        lookupModel.mutate(modelId, {
          onSuccess: (data: Record<string, unknown>) =>
            resolve({
              name: data.name as string | undefined,
              description: data.description as string | undefined,
              contextWindow: data.contextWindow as number | undefined,
              maxOutput: data.maxOutput as number | undefined,
              inputPrice: data.inputPrice as number | undefined,
              outputPrice: data.outputPrice as number | undefined,
              cacheWritePrice: data.cacheWritePrice as number | undefined,
              cacheReadPrice: data.cacheReadPrice as number | undefined,
            }),
          onError: (err) => reject(err),
        });
      });
    },
    [lookupModel],
  );

  const handleSubmit = useCallback(
    async (values: ModelFormValues) => {
      await new Promise<void>((resolve, reject) => {
        updateModel.mutate(
          { id: model.id, data: { ...values } },
          { onSuccess: () => resolve(), onError: (err) => reject(err) },
        );
      });
    },
    [updateModel, model.id],
  );

  return (
    <ModelFormDialog
      open={open}
      onOpenChange={onOpenChange}
      mode="admin"
      title={t("models.editModelTitle")}
      description={t("models.editModelDescription")}
      lookupPlaceholder={t("models.lookupPlaceholder")}
      initialValues={{
        slug: model.slug,
        name: model.name,
        description: model.description ?? "",
        provider: model.provider,
        gatewayModelId: model.gatewayModelId,
        contextWindow: model.contextWindow,
        maxOutput: model.maxOutput,
        inputPrice: model.inputPrice,
        outputPrice: model.outputPrice,
        cacheWritePrice: model.cacheWritePrice,
        cacheReadPrice: model.cacheReadPrice,
        threshold: model.threshold,
        minTier: model.minTier,
        reasoningEffort: model.reasoningEffort,
      }}
      onLookup={handleLookup}
      onSubmit={handleSubmit}
      submitLabel={t("models.save")}
      isSubmitting={updateModel.isPending}
    />
  );
}
