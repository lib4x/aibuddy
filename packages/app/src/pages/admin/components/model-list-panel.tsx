import { useCallback, useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Model } from "@zapvol/common";
import { formatProviderName } from "@zapvol/common";

import { ModelFormDialog, type LookupModelResult, type ModelFormValues } from "@/components/model/model-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  useAdminCreateModel,
  useAdminDeleteModel,
  useAdminLookupModel,
  useAdminUpdateModel,
} from "@/hooks/queries/use-admin";

// ============================================================================
// Admin model type (extends Model with server-internal fields)
// ============================================================================

export interface AdminModel extends Model {
  gatewayModelId: string;
  enabled: boolean;
  sortOrder: number;
}

// ============================================================================
// Add Model Dialog
// ============================================================================

export function AddModelDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation("admin");
  const createModel = useAdminCreateModel();
  const lookupModel = useAdminLookupModel();

  const handleLookup = useCallback(
    async (modelId: string): Promise<LookupModelResult> => {
      return new Promise((resolve, reject) => {
        lookupModel.mutate(modelId, {
          onSuccess: (data: Record<string, unknown>) =>
            resolve({
              slug: data.slug as string | undefined,
              name: data.name as string | undefined,
              description: data.description as string | undefined,
              provider: data.provider as string | undefined,
              gatewayModelId: data.gatewayModelId as string | undefined,
              contextWindow: data.contextWindow as number | undefined,
              maxOutput: data.maxOutput as number | undefined,
              inputPrice: data.inputPrice as number | undefined,
              outputPrice: data.outputPrice as number | undefined,
              threshold: data.threshold as number | undefined,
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
        createModel.mutate(
          { ...values, providers: [values.provider], capabilities: { tools: true } },
          { onSuccess: () => resolve(), onError: (err) => reject(err) },
        );
      });
    },
    [createModel],
  );

  return (
    <ModelFormDialog
      open={open}
      onOpenChange={onOpenChange}
      mode="admin"
      title={t("models.addModelTitle")}
      description={t("models.addModelDescription")}
      lookupPlaceholder={t("models.lookupPlaceholder")}
      onLookup={handleLookup}
      onSubmit={handleSubmit}
      submitLabel={t("models.create")}
      isSubmitting={createModel.isPending}
    />
  );
}

// ============================================================================
// Edit Model Dialog
// ============================================================================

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
        threshold: model.threshold,
        minTier: model.minTier,
      }}
      onLookup={handleLookup}
      onSubmit={handleSubmit}
      submitLabel={t("models.save")}
      isSubmitting={updateModel.isPending}
    />
  );
}

// ============================================================================
// Model Row
// ============================================================================

const PROVIDER_ICONS: Record<string, string> = {
  openai: "simple-icons:openai",
  anthropic: "simple-icons:anthropic",
  google: "simple-icons:google",
  meta: "simple-icons:meta",
  mistral: "ri:sparkling-2-fill",
  deepseek: "ri:sparkling-2-fill",
};

function ModelRow({ model }: { model: AdminModel }) {
  const { t } = useTranslation("admin");
  const updateModel = useAdminUpdateModel();
  const deleteModel = useAdminDeleteModel();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleToggleEnabled = (enabled: boolean) => {
    updateModel.mutate({ id: model.id, data: { enabled } });
  };

  const handleDelete = () => {
    deleteModel.mutate(model.id, { onSuccess: () => setConfirmDelete(false) });
  };

  const tierColors: Record<string, string> = {
    lite: "text-green-600",
    pro: "text-blue-600",
    ultra: "text-purple-600",
  };

  const providerIcon = PROVIDER_ICONS[model.provider] ?? "mdi:cube-outline";

  return (
    <>
      <div className="flex items-center justify-between py-4">
        <div className="flex items-center gap-3.5">
          <div className="bg-muted flex size-10 items-center justify-center rounded-xl">
            <Icon icon={providerIcon} className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">{model.name}</p>
              <Badge variant="outline" className={`text-[10px] ${tierColors[model.minTier] ?? ""}`}>
                {model.minTier}
              </Badge>
              {!model.enabled && (
                <Badge variant="secondary" className="text-[10px]">
                  {t("models.disabled")}
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {formatProviderName(model.provider)} · {(model.contextWindow / 1000).toFixed(0)}K ctx · $
              {model.inputPrice} / ${model.outputPrice}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:text-destructive"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => setEditOpen(true)}>
            <SquarePen className="size-4" />
          </Button>
          <Switch checked={model.enabled} onCheckedChange={handleToggleEnabled} disabled={updateModel.isPending} />
        </div>
      </div>

      {/* Edit dialog */}
      <EditModelDialog model={model} open={editOpen} onOpenChange={setEditOpen} />

      {/* Delete confirmation */}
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
    </>
  );
}

// ============================================================================
// Main Panel
// ============================================================================

export function ModelListPanel({ models }: { models: AdminModel[] }) {
  const sorted = [...models].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="border-border rounded-xl border">
      <div className="divide-border divide-y px-5">
        {sorted.map((model) => (
          <ModelRow key={model.id} model={model} />
        ))}
      </div>
    </div>
  );
}
