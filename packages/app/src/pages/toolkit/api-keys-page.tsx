import { useState } from "react";
import { Key, Loader2, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, SUPPORTED_PROVIDERS, type ApiKeyInfo, type Model, type ProviderMeta } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ModelFormDialog, type ModelFormValues } from "@/components/model/model-form-dialog";
import { ProviderIcon } from "@/components/provider-icon";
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
import { Switch } from "@/components/ui/switch";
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
  const { t: ts } = useTranslation("settings");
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
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: ts("sidebar.title", "Settings"), href: "/settings" },
              // When drilled into a provider, "API Keys" becomes the way back to the overview.
              selectedProvider
                ? { label: t("apiKeys.title"), onClick: () => setActiveProvider(null) }
                : { label: t("apiKeys.title") },
              ...(selectedProvider ? [{ label: selectedProvider.name }] : []),
            ]}
          />
        }
      />
      <ScrollArea className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl">
            {!selectedProvider && (
              <div>
                <h2 className="text-xl font-bold">{t("apiKeys.title")}</h2>
                <p className="text-muted-foreground mt-1 text-sm">{t("apiKeys.description")}</p>
              </div>
            )}

            <div className={selectedProvider ? undefined : "mt-6"}>
              {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : selectedProvider ? (
                <ProviderTab
                  provider={selectedProvider}
                  apiKey={keyMap.get(selectedProvider.id)}
                  models={modelsByProvider[selectedProvider.id] ?? []}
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
              reasoningEffort: editingModel.reasoningEffort,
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
                  reasoningEffort: values.reasoningEffort,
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
                reasoningEffort: values.reasoningEffort,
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
    </div>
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
}: {
  keyMap: Map<string, ApiKeyInfo>;
  modelsByProvider: Record<string, Model[]>;
  onSelectProvider: (id: string) => void;
  onToggleEnabled: (provider: string, enabled: boolean) => void;
  onDelete: (provider: string) => void;
}) {
  const { t } = useTranslation("toolkit");
  const configuredProviders = SUPPORTED_PROVIDERS.filter((p) => keyMap.has(p.id));
  const unconfiguredProviders = SUPPORTED_PROVIDERS.filter((p) => !keyMap.has(p.id));

  if (configuredProviders.length === 0 && unconfiguredProviders.length === 0) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-12 text-sm">
        <Key className="size-10 opacity-40" />
        <p>{t("apiKeys.noProvidersAvailable")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {configuredProviders.length > 0 && (
        <section>
          <h3 className="text-base font-semibold">{t("sidebar.configured")}</h3>
          <div className="border-border mt-3 rounded-xl border">
            <div className="divide-border divide-y px-5">
              {configuredProviders.map((provider) => (
                <ProviderRow
                  key={provider.id}
                  provider={provider}
                  apiKey={keyMap.get(provider.id)!}
                  modelCount={modelsByProvider[provider.id]?.length ?? 0}
                  onOpen={() => onSelectProvider(provider.id)}
                  onToggleEnabled={(enabled) => onToggleEnabled(provider.id, enabled)}
                  onDelete={() => onDelete(provider.id)}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {unconfiguredProviders.length > 0 && (
        <section>
          <h3 className="text-base font-semibold">{t("apiKeys.availableProviders")}</h3>
          <div className="border-border mt-3 rounded-xl border">
            <div className="divide-border divide-y px-5">
              {unconfiguredProviders.map((provider) => (
                <ProviderRow key={provider.id} provider={provider} onOpen={() => onSelectProvider(provider.id)} />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * One provider row — mirrors the MCP page's server rows for a consistent
 * "manage a connection" surface. Configured providers show an enable switch +
 * delete and drill into the key/model detail; available providers show an
 * "add key" affordance. The identity block (logo + name) is the drill target.
 */
function ProviderRow({
  provider,
  apiKey,
  modelCount = 0,
  onOpen,
  onToggleEnabled,
  onDelete,
}: {
  provider: ProviderMeta;
  apiKey?: ApiKeyInfo;
  modelCount?: number;
  onOpen: () => void;
  onToggleEnabled?: (enabled: boolean) => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation("toolkit");
  const description = t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") });

  return (
    <div className="flex items-center justify-between gap-3 py-4">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 items-center gap-3.5 text-left transition-opacity hover:opacity-80"
      >
        <ProviderIcon provider={provider.id} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold">{provider.name}</span>
            {apiKey && (
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  apiKey.enabled ? "bg-green-500" : "bg-muted-foreground/40",
                )}
              />
            )}
          </div>
          <p className="text-muted-foreground mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
            {apiKey ? (
              <>
                <span className="truncate font-mono">{apiKey.maskedKey}</span>
                {modelCount > 0 && (
                  <span className="shrink-0 opacity-70">
                    · {modelCount} {t("providerCard.models")}
                  </span>
                )}
              </>
            ) : (
              <span className="truncate">{description}</span>
            )}
          </p>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-2">
        {apiKey ? (
          <>
            <Switch checked={apiKey.enabled} onCheckedChange={onToggleEnabled} />
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-8"
              onClick={onDelete}
              aria-label={t("apiKeys.delete")}
            >
              <Trash2 className="size-4" />
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={onOpen}>
            <Plus className="size-4" />
            {t("apiKeys.addKey")}
          </Button>
        )}
      </div>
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
  onCreateKey,
  onToggleEnabled,
  onDelete,
  onAddModel,
  onEditModel,
  onDeleteModel,
}: {
  provider: ProviderMeta;
  apiKey?: ApiKeyInfo;
  models: Model[];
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
    <div className="surface-elevated rounded-xl p-6">
      <div className="mb-5 flex items-center gap-3">
        <ProviderIcon provider={provider.id} size="lg" />
        <div>
          <h3 className="font-prose text-sm font-semibold">{provider.name}</h3>
          <p className="text-muted-foreground text-xs">
            {t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") })}
          </p>
        </div>
      </div>

      <AddApiKeyForm
        key={provider.id}
        provider={provider.id}
        onSubmit={async (input) => {
          await onCreateKey.mutateAsync(input);
        }}
        isSubmitting={onCreateKey.isPending}
      />
    </div>
  );
}
