import { useState } from "react";
import { Key, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, SUPPORTED_PROVIDERS, type ApiKeyInfo, type Model } from "@zapvol/common";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ModelFormDialog, type ModelFormValues } from "@/components/model/model-form-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useAddApiKey, useApiKeyList, useRemoveApiKey, useUpdateApiKey } from "@/hooks/queries/use-api-key";
import {
  useAddUserModel,
  useLookupModel,
  useRemoveUserModel,
  useUpdateUserModel,
  useUserModelList,
} from "@/hooks/queries/use-model";

import { AddApiKeyForm } from "./components/add-api-key-form";
import { ProviderCard } from "./components/provider-card";
import { useToolkitStore } from "./store/toolkit-store";

export function ApiKeysPage() {
  const { t } = useTranslation("toolkit");
  const { activeProvider, setActiveProvider } = useToolkitStore();

  const { data: apiKeys = [], isLoading: keysLoading } = useApiKeyList();
  const { data: userModels = [], isLoading: modelsLoading } = useUserModelList();

  const createApiKey = useAddApiKey();
  const deleteApiKey = useRemoveApiKey();
  const updateApiKey = useUpdateApiKey();
  const createModel = useAddUserModel();
  const updateModel = useUpdateUserModel();
  const deleteModel = useRemoveUserModel();
  const lookupModel = useLookupModel();

  const [showAddModel, setShowAddModel] = useState<string | null>(null);
  const [editingModel, setEditingModel] = useState<Model | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const isLoading = keysLoading || modelsLoading;

  const keyMap = new Map(apiKeys.map((k) => [k.provider, k]));
  const modelsByProvider = userModels.reduce<Record<string, Model[]>>((acc, m) => {
    (acc[m.provider] ??= []).push(m);
    return acc;
  }, {});

  const selectedProvider = activeProvider ? SUPPORTED_PROVIDERS.find((p) => p.id === activeProvider) : null;

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("apiKeys.breadcrumbToolkit"), href: "/toolkit/skills" }, { label: t("apiKeys.title") }]}
          />
        }
      />
      <ScrollArea className="flex-1">
        <div className="px-8 py-6">
          <div className="mx-auto w-full max-w-3xl">
            <div>
              <h2 className="text-xl font-bold">{t("apiKeys.title")}</h2>
              <p className="text-muted-foreground mt-1 text-sm">{t("apiKeys.description")}</p>
            </div>

            <div className="mt-6">
              {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : selectedProvider ? (
                <ProviderTab
                  provider={selectedProvider}
                  apiKey={keyMap.get(selectedProvider.id)}
                  models={modelsByProvider[selectedProvider.id] ?? []}
                  existingProviders={apiKeys.map((k) => k.provider)}
                  onCreateKey={createApiKey}
                  onToggleEnabled={(enabled) =>
                    updateApiKey.mutate({ provider: selectedProvider.id, data: { enabled } })
                  }
                  onDelete={() => setConfirmDelete(selectedProvider.id)}
                  onAddModel={() => setShowAddModel(selectedProvider.id)}
                  onEditModel={setEditingModel}
                  onDeleteModel={(id) => deleteModel.mutate(id)}
                />
              ) : (
                <OverviewTab
                  keyMap={keyMap}
                  modelsByProvider={modelsByProvider}
                  onSelectProvider={setActiveProvider}
                  onToggleEnabled={(provider, enabled) => updateApiKey.mutate({ provider, data: { enabled } })}
                  onDelete={setConfirmDelete}
                  onAddModel={setShowAddModel}
                  onEditModel={setEditingModel}
                  onDeleteModel={(id) => deleteModel.mutate(id)}
                />
              )}
            </div>
          </div>
        </div>

        {/* Edit Model Dialog */}
        {editingModel && (
          <ModelFormDialog
            open
            onOpenChange={() => setEditingModel(null)}
            mode="byok"
            provider={editingModel.provider}
            title={t("apiKeys.editModelTitle")}
            description={t("apiKeys.editModelDescription")}
            initialValues={{
              slug: editingModel.slug,
              name: editingModel.name,
              description: editingModel.description ?? "",
              contextWindow: editingModel.contextWindow,
              maxOutput: editingModel.maxOutput,
              inputPrice: editingModel.inputPrice,
              outputPrice: editingModel.outputPrice,
            }}
            submitLabel={t("apiKeys.save")}
            onLookup={(modelId) =>
              new Promise((resolve, reject) => lookupModel.mutate(modelId, { onSuccess: resolve, onError: reject }))
            }
            onSubmit={async (values: ModelFormValues) => {
              await updateModel.mutateAsync({
                id: editingModel.id,
                input: {
                  modelId: values.slug,
                  displayName: values.name,
                  contextWindow: values.contextWindow,
                  maxOutput: values.maxOutput,
                  inputPrice: values.inputPrice,
                  outputPrice: values.outputPrice,
                },
              });
            }}
            isSubmitting={updateModel.isPending}
          />
        )}

        {/* Add Model Dialog */}
        {showAddModel && (
          <ModelFormDialog
            open
            onOpenChange={() => setShowAddModel(null)}
            mode="byok"
            provider={showAddModel}
            title={`${t("apiKeys.addModelTitle")} — ${providerMetaMap[showAddModel]?.name ?? showAddModel}`}
            description={t("apiKeys.addModelDescription")}
            onLookup={(modelId) =>
              new Promise((resolve, reject) => lookupModel.mutate(modelId, { onSuccess: resolve, onError: reject }))
            }
            onSubmit={async (values: ModelFormValues) => {
              await createModel.mutateAsync({
                provider: values.provider,
                modelId: values.slug,
                displayName: values.name,
                contextWindow: values.contextWindow,
                maxOutput: values.maxOutput,
                inputPrice: values.inputPrice,
                outputPrice: values.outputPrice,
              });
            }}
            isSubmitting={createModel.isPending}
          />
        )}

        {/* Delete Confirmation Dialog */}
        <Dialog open={!!confirmDelete} onOpenChange={() => setConfirmDelete(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("apiKeys.deleteTitle")}</DialogTitle>
              <DialogDescription>
                {t("apiKeys.deleteDescription", {
                  provider: confirmDelete ? providerMetaMap[confirmDelete]?.name : "",
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmDelete(null)}>
                {t("apiKeys.cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={deleteApiKey.isPending}
                onClick={async () => {
                  if (confirmDelete) {
                    await deleteApiKey.mutateAsync(confirmDelete);
                    setConfirmDelete(null);
                  }
                }}
              >
                {deleteApiKey.isPending ? t("apiKeys.deleting") : t("apiKeys.delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </ScrollArea>
    </Island>
  );
}

// ============================================================================
// Overview Tab
// ============================================================================

function OverviewTab({
  keyMap,
  modelsByProvider,
  onSelectProvider,
  onToggleEnabled,
  onDelete,
  onAddModel,
  onEditModel,
  onDeleteModel,
}: {
  keyMap: Map<string, ApiKeyInfo>;
  modelsByProvider: Record<string, Model[]>;
  onSelectProvider: (id: string) => void;
  onToggleEnabled: (provider: string, enabled: boolean) => void;
  onDelete: (provider: string) => void;
  onAddModel: (provider: string) => void;
  onEditModel: (model: Model) => void;
  onDeleteModel: (id: string) => void;
}) {
  const { t } = useTranslation("toolkit");
  const configuredProviders = SUPPORTED_PROVIDERS.filter((p) => keyMap.has(p.id));
  const unconfiguredProviders = SUPPORTED_PROVIDERS.filter((p) => !keyMap.has(p.id));

  return (
    <div className="space-y-6">
      {configuredProviders.map((provider) => {
        const key = keyMap.get(provider.id)!;
        const models = modelsByProvider[provider.id] ?? [];
        return (
          <ProviderCard
            key={provider.id}
            provider={provider}
            apiKey={key}
            models={models}
            onToggleEnabled={(enabled) => onToggleEnabled(provider.id, enabled)}
            onDelete={() => onDelete(provider.id)}
            onAddModel={() => onAddModel(provider.id)}
            onEditModel={onEditModel}
            onDeleteModel={onDeleteModel}
          />
        );
      })}

      {unconfiguredProviders.length > 0 && (
        <div>
          {configuredProviders.length > 0 && (
            <p className="text-muted-foreground mb-3 text-xs font-medium uppercase">
              {t("apiKeys.availableProviders")}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            {unconfiguredProviders.map((p) => (
              <button
                key={p.id}
                onClick={() => onSelectProvider(p.id)}
                className="border-border hover:bg-muted/50 flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors"
              >
                <div className="bg-muted flex size-9 items-center justify-center rounded-lg">
                  <img alt={p.name} src={`https://models.dev/logos/${p.id}.svg`} className="size-5 dark:invert" />
                </div>
                <div>
                  <p className="text-sm font-medium">{p.name}</p>
                  <p className="text-muted-foreground text-xs">{t("apiKeys.clickToConfigure")}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {configuredProviders.length === 0 && unconfiguredProviders.length === 0 && (
        <div className="text-muted-foreground flex flex-col items-center gap-3 py-12 text-sm">
          <Key className="size-10 opacity-40" />
          <p>{t("apiKeys.noProvidersAvailable")}</p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Provider Tab
// ============================================================================

function ProviderTab({
  provider,
  apiKey,
  models,
  existingProviders,
  onCreateKey,
  onToggleEnabled,
  onDelete,
  onAddModel,
  onEditModel,
  onDeleteModel,
}: {
  provider: import("@zapvol/common").ProviderMeta;
  apiKey?: ApiKeyInfo;
  models: Model[];
  existingProviders: string[];
  onCreateKey: ReturnType<typeof useAddApiKey>;
  onToggleEnabled: (enabled: boolean) => void;
  onDelete: () => void;
  onAddModel: () => void;
  onEditModel: (model: Model) => void;
  onDeleteModel: (id: string) => void;
}) {
  const { t } = useTranslation("toolkit");

  if (apiKey) {
    return (
      <div className="space-y-6">
        <ProviderCard
          provider={provider}
          apiKey={apiKey}
          models={models}
          onToggleEnabled={onToggleEnabled}
          onDelete={onDelete}
          onAddModel={onAddModel}
          onEditModel={onEditModel}
          onDeleteModel={onDeleteModel}
        />
      </div>
    );
  }

  return (
    <div className="border-border rounded-xl border p-6">
      <div className="mb-5 flex items-center gap-3">
        <div className="bg-muted flex size-10 items-center justify-center rounded-lg">
          <img alt={provider.name} src={`https://models.dev/logos/${provider.id}.svg`} className="size-5 dark:invert" />
        </div>
        <div>
          <h3 className="text-sm font-semibold">{provider.name}</h3>
          <p className="text-muted-foreground text-xs">
            {provider.compatMode === "openai-compatible"
              ? t("apiKeys.openaiCompatible")
              : provider.compatMode === "gateway"
                ? t("apiKeys.gatewayProvider")
                : t("apiKeys.enterKeyToStart")}
          </p>
        </div>
      </div>

      <AddApiKeyForm
        existingProviders={existingProviders}
        fixedProvider={provider.id}
        onSubmit={async (input) => {
          await onCreateKey.mutateAsync(input);
        }}
        isSubmitting={onCreateKey.isPending}
      />
    </div>
  );
}
