import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import {
  ModelFormDialog,
  type LookupModelResult,
  type ModelFormValues,
} from "@aibuddy/app/components/model/model-form-dialog";
import { DataTable } from "@aibuddy/app/components/table";
import { useAdminCreateModel, useAdminLookupModel, useAdminModels } from "@aibuddy/web-admin/hooks/use-admin";

import { useColumns } from "./model-columns";
import { Toolbar } from "./model-toolbar";
import type { AdminModel } from "./model-types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fuzzyFilter = (row: any, _columnId: string, value: string) => {
  const search = value.toLowerCase();
  const m = row.original as AdminModel;
  return (
    m.name.toLowerCase().includes(search) ||
    m.slug.toLowerCase().includes(search) ||
    m.provider.toLowerCase().includes(search)
  );
};

export function ModelsDatatable() {
  const { t } = useTranslation("admin");
  const columns = useColumns();
  const { data, isLoading, error, refetch } = useAdminModels();

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2">
        <p className="text-destructive text-sm">{error.message}</p>
        <button onClick={() => void refetch()} className="text-primary text-sm underline">
          {t("models.refresh")}
        </button>
      </div>
    );
  }

  const models = ((data ?? []) as AdminModel[]).slice().sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <DataTable<AdminModel>
      columns={columns}
      data={models}
      storageKey="admin-models-1"
      loading={isLoading}
      globalFilterFn={fuzzyFilter}
      // Provider is merged into the name cell; the column stays alive (hidden) so its
      // faceted filter + counts keep working.
      hiddenDataColumns={["provider"]}
      renderToolbar={(table) => <Toolbar table={table} data={models} />}
      onRefetch={() => void refetch()}
    />
  );
}

// ============================================================================
// Add Model Dialog (kept here so models-page can mount it from the header button)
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
              cacheWritePrice: data.cacheWritePrice as number | undefined,
              cacheReadPrice: data.cacheReadPrice as number | undefined,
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
